# HelloDoc 编辑器「复制给 AI 并实时对比同步」设计方案

## 1. 背景与意图

用户在 Chrome 中使用 HelloDoc 编辑器编写文档时，经常需要借助本地 AI 工具（如 Codex、Antigravity）结合本地代码库或上下文对文档进行润色、扩写或重构，并希望 AI 通过 HelloDoc MCP 直接将结果写回知识库，随后 Chrome 中的编辑器无需整页刷新即可收到提示，并在对比确认后一键应用最新版本。

## 2. 目标、非目标与反目标

### 目标 (Goals)
- **一键导出上下文**：在编辑器工具栏提供「复制给 AI」按钮，一键复制当前文档正文以及结构化的 MCP 更新指引（`documentId`、`knowledgeBaseId`、`expectedVersion` 等），粘贴给 Codex / Antigravity 即可开箱即用。
- **实时变更通知**：AI 通过 MCP `update_document` 写回服务端后，已打开该文档的 Chrome 页面实时感知变更（不依赖用户手动 F5 刷新）。
- **安全对比应用**：Chrome 端不直接静默覆盖编辑区，而是弹出醒目提示条，支持一键打开双栏 Markdown Diff 弹窗，确认差异后再应用到编辑器。

### 非目标 (Non-goals)
- 本次不实现多人字符级 CRDT/OT 实时协同合并，也不修改现有协同编辑锁的核心互斥规则。
- 不实现浏览器插件或让本地 AI 直接控制 Chrome DOM。
- 不在第一版中做复杂的自定义 Prompt 模板编辑器（先提供清晰、可维护的默认模板）。

### 反目标 (Anti-goals)
- **禁止静默丢弃用户本地修改**：如果用户在等待 AI 期间又在 Chrome 中手动修改了文档，绝对不能直接覆盖。
- **禁止自动保存回滚 AI 修改**：不能因为编辑器后台防抖自动保存误把旧内容写回服务端，导致覆盖 AI 的更新或触发无效冲突。
- **禁止在未开启多人协作时误开启编辑锁**：单人模式下建立 WebSocket 监听仅用于接收变更通知，不能把当前编辑器变成只读锁定状态。

## 3. 现有架构约束

1. **WebSocket 通道现成但与协作锁耦合**：[DocCollabHandler.java](file:///Users/liyc/code/github-me/hellodoc-feat/hellodoc-server/src/main/java/com/nopkg/hellodoc/websocket/DocCollabHandler.java) 已维护 `docId -> WebSocketSession` 映射及 JWT 握手鉴权；但前端 [DocumentEditor.vue](file:///Users/liyc/code/github-me/hellodoc-feat/hellodoc-client/src/components/DocumentEditor.vue#L456) 中 `isCollabFeatureEnabled` 默认关闭，未开启协作时不会建立 WebSocket 连接，且 [useDocumentCollab.ts](file:///Users/liyc/code/github-me/hellodoc-feat/hellodoc-client/src/composables/useDocumentCollab.ts#L87-L94) 在连接后若未持锁会判定为 `isReadOnlyByCollab = true`。
2. **MCP 版本并发校验**：MCP `update_document`（[McpConfiguration.java](file:///Users/liyc/code/github-me/hellodoc-feat/hellodoc-server/src/main/java/com/nopkg/hellodoc/mcp/McpConfiguration.java#L103-L111)）要求传入 `expectedVersion`；若前端有未保存草稿，复制前必须先落库同步版本号。
3. **Diff 弹窗基础完备**：[RevisionDiffDialog.vue](file:///Users/liyc/code/github-me/hellodoc-feat/hellodoc-client/src/components/editor/RevisionDiffDialog.vue) 已内置双栏 Markdown `<Diff>` 组件，可直接复用或扩展用于“本地当前内容 vs 服务端 AI 最新版本”的对比。

## 4. 方案选型 (Approaches)

考虑过以下三种实现路径：

| 方案 | 核心机制 | 优点 | 缺点与取舍 |
| :--- | :--- | :--- | :--- |
| **方案一：复用现有 WebSocket + 切回窗口兜底（已选）** | 解耦 WS 通知订阅与协作锁；MCP 写回后广播 `doc_updated`；前端收信提示，辅以 `visibilitychange` 版本核对 | 几乎零延迟，复用现有 WS 鉴权与 `DocCollabHandler`，无新协议维护成本 | 需小心解耦 `useDocumentCollab.ts` 的只读锁判定 |
| 方案二：纯前端切回窗口 + 短轮询 | 不改后端推送，靠标签页切回和定时轮询比对 `version` | 改动极小 | 双屏并排不切窗口时有延迟，轮询生命周期难界定 |
| 方案三：新增 SSE 独立通知流 | 后端新建 `/events` SSE 端点推送 | 单向语义轻 | 与现有 WS 鉴权、重连基础设施重复建设 |

最终采用 **方案一**，兼顾实时性、可靠性与既有架构一致性。

## 5. 详细设计

### 5.1 一键「复制给 AI」交互与 Prompt 模板
1. **触发位置**：在编辑器顶部操作栏新增「复制给 AI」按钮（仅对普通未加密可编辑文档显示）。
2. **前置落库**：点击后先检查是否有未保存改动或正在进行的防抖保存；若有，先执行一次保存（flush），确保本地正文与服务端 `version` 完全一致，并更新本地状态，避免之后自动保存误触发或 AI 拿到旧版本。
3. **剪贴板内容结构**：
   - **任务说明**：提示 AI 优化以下文档并直接写回。
   - **MCP 更新参数与规则**：
     - `knowledgeBaseId`、`documentId`、`title`、当前 `version`（提示作为 `expectedVersion`）。
     - 明确指示调用 HelloDoc MCP 的 `update_document` 工具（`mode: "replace"`），若遇到 `VERSION_CONFLICT` 先调用 `read_document` 重新读取再合并。
   - **文档正文**：当前最新 Markdown 内容。
4. **本地基线记录**：记录本次发出的基准版本 `aiSyncBaselineVersion = currentDoc.version`，并将 UI 状态标记为“等待 AI 更新”（可选轻提示）。

### 5.2 后端事件广播
1. **事件触发时机**：在 MCP `update_document`（或文档更新服务在非编辑器协同来源更新时）**数据库事务提交成功后**（使用 `TransactionSynchronizationManager.registerSynchronization` 的 `afterCommit` 钩子，或 Spring `ApplicationEvent` + `@TransactionalEventListener(phase = AFTER_COMMIT)`），确保前端收到通知时立刻查询接口一定能读到新数据。
2. **广播内容**：在 `DocCollabHandler` 新增公共方法 `broadcastDocUpdated(Long docId, Long newVersion, String source)`，向 `docSessions.get(docId)` 中的在线会话发送 JSON 消息：
   ```json
   {
     "type": "doc_updated",
     "data": {
       "docId": 123,
       "version": 13,
       "source": "mcp",
       "updatedAt": "2026-11-30T15:30:00Z"
     }
   }
   ```

### 5.3 前端无锁通知订阅与兜底
1. **轻量化 WS 订阅**：
   - 将 `useDocumentCollab.ts` 的连接能力拆分为支持“仅通知模式（`notifyOnly`）”：当 `isCollabFeatureEnabled` 为 `false` 时，打开文档仍可建立 WebSocket 连接（不发 `lock` 请求），且 `isReadOnlyByCollab` 在 `notifyOnly` 模式下恒为 `false`，不影响单人正常编辑。
   - 收到 `type === 'doc_updated'` 时，比对 `data.version` 是否大于当前已知服务端版本（及本地 `currentDoc.version`）；若是，则触发“发现新版本”状态。
2. **切回窗口兜底（`visibilitychange` / `focus`）**：
   - 当浏览器标签页从后台切回前台时，如果当前文档处于打开状态（尤其是处于“等待 AI 更新”状态时），调用一次轻量的文档元信息/版本检查接口；若服务端 `version` 大于本地已知版本，同样触发“发现新版本”状态，彻底消除 WS 断线或休眠唤醒漏消息的隐患。

### 5.4 提示条与 Diff 对比应用
1. **非阻塞提示条**：
   - 收到新版本通知后，在编辑器顶部展示横幅：`💡 AI / 外部已更新此文档（v{old} → v{new}）`，提供 **[对比并应用]** 与 **[忽略]** 按钮。
   - 如果后续又有更新版本（如 AI 连续改了两次），横幅版本号自动刷新为最新。
2. **Diff 对比弹窗**：
   - 点击 **[对比并应用]** 后，拉取服务端最新文档正文，打开对比弹窗（复用 `RevisionDiffDialog` 或抽取通用 `DocDiffDialog`）：
     - 左侧（`prev`）：当前编辑器中的本地内容。
     - 右侧（`current`）：服务端 AI 刚写回的最新内容。
   - 用户点击 **[应用最新版本]** 后，将最新正文、标题与 `version` 同步到编辑器并关闭弹窗与横幅；若点击取消，保留当前编辑区不变。

## 6. 留给实现阶段的注意事项

- 确认前端获取文档最新内容/元信息的 API 路径与返回值字段（`version`、`content`、`title`），避免多余全量列表请求。
- 检查 `RevisionDiffDialog.vue` 的按钮文案与事件签名，判断是否抽离通用弹窗或通过 props 模式区分“恢复历史版本”与“应用外部最新更新”。
- 在后端确认 `update_document` 具体所在的 Service 类与事务边界，确保广播严格发生在事务提交之后。
- 为前端 WS `doc_updated` 处理与后端广播方法补充对应的单元测试/回归验证。
