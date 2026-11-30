# HelloDoc 编辑器「复制给 AI 并实时对比同步」实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 HelloDoc 编辑器中增加「复制给 AI」按钮，并在 AI 通过 MCP `update_document` 写回服务端后，通过 WebSocket + 切回窗口兜底实时通知 Chrome 编辑器，支持双栏 Diff 对比后一键应用最新版本。

**Architecture:** 后端在 `McpUpdateService.update(...)` 更新文档成功并提交事务后，通过 Spring 事件机制触发 `DocCollabHandler` 向对应 `docId` 的在线 WebSocket 会话广播 `doc_updated` 消息；前端将 `useDocumentCollab.ts` 的通知监听与“多人协作只读锁”解耦，收到 `doc_updated` 或在 `visibilitychange` 切回标签页检测到服务端版本号变大时，在编辑器顶部展示提示条，点击后复用 `RevisionDiffDialog.vue` 对比本地内容与服务端最新版并确认应用。

**Tech Stack:** Java 17 / Spring Boot 3 / Spring WebSocket / JUnit 5, Vue 3 / TypeScript / Vite / Vitest or Node test runner.

**Spec:** [2026-11-30-ai-mcp-sync-design.md](file:///Users/liyc/code/github-me/hellodoc-feat/docs/superpowers/specs/2026-11-30-ai-mcp-sync-design.md)

## Global Constraints

- 未开启多人协作（`isCollabFeatureEnabled = false`）时，WebSocket 仅作为变更通知通道，绝对不能将 `isReadOnlyByCollab` 置为 `true`。
- 后端 `doc_updated` 广播必须在数据库事务 `AFTER_COMMIT` 阶段执行，确保前端收到推送时查询接口能读到最新正文与版本号。
- 收到外部更新后禁止静默覆盖编辑器内容，必须先显示提示条并允许用户通过双栏 Diff 对比确认后再应用。
- 点击「复制给 AI」前若本地有未保存改动，必须先执行保存落库并刷新 `currentVersion`，确保 AI 拿到的 `expectedVersion` 与服务端一致。
- 代码注释与提交信息遵循中文规范。

## Review Focus

- **未保存改动被覆盖**：用户在等待 AI 期间又在编辑器手动修改了几行，此时收到 `doc_updated`，点击「对比并应用」必须清晰展示“本地未保存内容 vs AI 最新内容”，用户取消时本地编辑区内容完整保留。
- **单人模式误锁定**：`isCollabFeatureEnabled` 为 `false` 且建立通知型 WS 连接时，`isReadOnlyByCollab` 必须始终为 `false`，不得出现“只读锁定”提示或禁用输入。
- **事务未提交先推送**：MCP `update_document` 更新后若在事务提交前发 WS 广播，前端立即拉取会拿到旧版本；必须验证广播发生在 `AFTER_COMMIT`。
- **WS 断线或电脑休眠漏通知**：浏览器后台休眠导致 WS 短暂断开期间 AI 完成了更新，用户切回 Chrome 标签页时 `visibilitychange` 兜底检查必须能发现版本号变化并弹出提示条。
- **连续多次更新**：AI 连续两次调用 `update_document`（如 `v12 -> v13 -> v14`），顶部提示条应自动更新为最新目标版本号 `v14`，对比时拉取 `v14` 正文。

---

### Task 1: 后端 `doc_updated` 事件与 WebSocket 广播

**Files:**
- Modify: `hellodoc-server/src/main/java/com/nopkg/hellodoc/websocket/DocCollabHandler.java`
- Create: `hellodoc-server/src/main/java/com/nopkg/hellodoc/mcp/McpDocumentUpdatedEvent.java`
- Modify: `hellodoc-server/src/main/java/com/nopkg/hellodoc/mcp/McpUpdateService.java`
- Create: `hellodoc-server/src/main/java/com/nopkg/hellodoc/websocket/DocUpdateBroadcastListener.java`
- Test: `hellodoc-server/src/test/java/com/nopkg/hellodoc/websocket/DocCollabHandlerBroadcastTest.java`

**Interfaces:**
- Produces: `DocCollabHandler.broadcastDocUpdated(Long docId, Integer version, String source, OffsetDateTime updatedAt)`
- Produces: WebSocket JSON payload `{ "type": "doc_updated", "data": { "docId": Long, "version": Integer, "source": String, "updatedAt": String } }`

- [ ] **Step 1: 为 `DocCollabHandler.broadcastDocUpdated` 编写失败测试**
  创建 `DocCollabHandlerBroadcastTest.java`，构造模拟 `WebSocketSession` 注入 `docSessions`（或通过连接建立），验证调用 `broadcastDocUpdated(docId, 13, "mcp", now)` 时会向该文档所有打开的会话发送包含 `type: "doc_updated"` 与 `version: 13` 的文本消息，且不会向其他 `docId` 会话发送。
- [ ] **Step 2: 运行测试确认失败**
  Run: `./gradlew test --tests com.nopkg.hellodoc.websocket.DocCollabHandlerBroadcastTest`
  Expected: 编译失败或测试失败（`broadcastDocUpdated` 尚未定义）。
- [ ] **Step 3: 实现事件、监听器与 `DocCollabHandler.broadcastDocUpdated`**
  1. 在 `DocCollabHandler` 新增 `broadcastDocUpdated(Long docId, Integer version, String source, OffsetDateTime updatedAt)`，向 `docSessions.get(docId)` 中所有 `isOpen()` 会话发送 `WsMessage("doc_updated", data)`。
  2. 新增 `McpDocumentUpdatedEvent(Long docId, Integer version, OffsetDateTime updatedAt)`。
  3. 在 `McpUpdateService.update(...)` 成功保存 `op` 后通过 `ApplicationEventPublisher` 发布 `McpDocumentUpdatedEvent`。
  4. 新增 `DocUpdateBroadcastListener`，使用 `@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)` 监听事件并调用 `docCollabHandler.broadcastDocUpdated(...)`。
- [ ] **Step 4: 运行后端相关测试验证通过**
  Run: `./gradlew test --tests com.nopkg.hellodoc.websocket.DocCollabHandlerBroadcastTest --tests com.nopkg.hellodoc.mcp.*`
  Expected: 全部 PASS。

---

### Task 2: 前端无锁通知型 WebSocket 订阅与切回窗口兜底

**Files:**
- Modify: `hellodoc-client/src/composables/useDocumentCollab.ts`
- Modify: `hellodoc-client/src/composables/editor/useDocumentEditorCore.ts`
- Test: `hellodoc-client/tests/collab-regressions.mjs` (或新增 `hellodoc-client/tests/ai-sync-notifications.mjs`)

**Interfaces:**
- Consumes: WebSocket message `{ type: 'doc_updated', data: { docId, version, source, updatedAt } }`
- Produces: `useDocumentCollab` 新增 `onDocUpdated?: (payload: { docId: number; version: number; source?: string }) => void` 与 `notifyOnly` 模式（当 `isCollabFeatureEnabled` 为 `false` 但文档为普通文件时，仍建立轻量 WS 连接接收 `doc_updated`，不发 `lock`、不置 `isReadOnlyByCollab = true`）。

- [ ] **Step 1: 编写回归测试覆盖单人通知模式与 `doc_updated` 分发**
  验证：当 `notifyOnly = true` 时连接建立后不会进入只读状态；收到 `doc_updated` 消息能正确回调版本号并忽略非当前文档消息。
- [ ] **Step 2: 运行测试确认失败**
  Run: `node --test hellodoc-client/tests/ai-sync-notifications.mjs`
  Expected: FAIL。
- [ ] **Step 3: 改造 `useDocumentCollab.ts`**
  - 在 `UseDocumentCollabOptions` 增加 `enableNotifySubscription?: Ref<boolean>` 和 `onDocUpdated` 回调。
  - 在 `watch([() => options.currentDoc.value?.id, () => options.isCollabFeatureEnabled.value, ...])` 中，只要开启协作 **或** 开启通知订阅（普通文档），即连接 WS；未开启协作时跳过 `lock` 相关只读判定（`isReadOnlyByCollab` 直接返回 `false`）。
  - 在 `ws.onmessage` 增加 `if (type === 'doc_updated')` 分支调用 `options.onDocUpdated?.(data)`。
- [ ] **Step 4: 运行测试验证通过**
  Run: `node --test hellodoc-client/tests/ai-sync-notifications.mjs hellodoc-client/tests/collab-regressions.mjs`
  Expected: 全部 PASS。

---

### Task 3: 「复制给 AI」按钮、Prompt 组装与顶部外部更新提示条

**Files:**
- Create: `hellodoc-client/src/composables/editor/useAiExternalSync.ts`
- Modify: `hellodoc-client/src/components/editor/DocumentEditorHeader.vue`
- Modify: `hellodoc-client/src/components/DocumentEditor.vue`
- Modify: `hellodoc-client/src/i18n/locales/zh-CN/common.ts`
- Modify: `hellodoc-client/src/i18n/locales/en-US/common.ts`

**Interfaces:**
- Produces: `useAiExternalSync` 管理 `pendingExternalUpdate: Ref<{ version: number; source?: string } | null>`、`waitingForAiSync: Ref<boolean>`、`copyForAi()`、`checkExternalUpdateNow()`、`dismissExternalUpdate()`；内置 `visibilitychange` / `window.focus` 兜底检查逻辑。

- [ ] **Step 1: 编写 `useAiExternalSync.ts` 逻辑与单元测试**
  测试覆盖：
  1. `copyForAi()` 若有未保存改动先调用 `saveBeforeCopy()`，再生成包含 `knowledgeBaseId`、`documentId`、`expectedVersion`、`update_document` 指引与 Markdown 正文的 Prompt 写入剪贴板。
  2. 收到更高版本通知时更新 `pendingExternalUpdate.value`；若版本不大于当前版本则忽略。
  3. 切回窗口触发 `checkExternalUpdateNow()` 查询文档元信息，发现服务端 `currentVersion` 更大时同样设置 `pendingExternalUpdate`。
- [ ] **Step 2: 运行测试确认失败后实现 `useAiExternalSync.ts`**
- [ ] **Step 3: 接入 `DocumentEditorHeader.vue`、`DocumentEditor.vue` 与 i18n**
  - 在 `DocumentEditorHeader.vue` 添加「复制给 AI」按钮（普通未加密可编辑文档可见，显示复制成功/等待状态）。
  - 在 `DocumentEditor.vue` 顶部（`versionConflict` 横幅同区域）添加外部更新提示条：`AI / 外部已更新此文档（vX → vY）`，提供「对比并应用」和「忽略」按钮。
- [ ] **Step 4: 运行前端类型检查与测试**
  Run: `npm --prefix hellodoc-client run type-check`（或 `vue-tsc --noEmit`）及单元测试。

---

### Task 4: 外部更新双栏 Diff 对比弹窗与一键应用

**Files:**
- Modify: `hellodoc-client/src/components/editor/RevisionDiffDialog.vue`（或支持 `mode: 'revision' | 'external-update'`）
- Modify: `hellodoc-client/src/components/DocumentEditor.vue`

- [ ] **Step 1: 扩展 `RevisionDiffDialog.vue` 支持外部更新对比模式**
  支持自定义标题（如“对比外部 / AI 更新”）与主按钮文案（如“应用最新版本”），`prev` 传入当前编辑器本地内容，`current` 传入拉取到的服务端最新正文。
- [ ] **Step 2: 在 `DocumentEditor.vue` 接入「对比并应用」流程**
  - 点击提示条「对比并应用」时，调用文档详情接口获取最新服务端正文、标题和版本号，打开 Diff 弹窗。
  - 用户确认「应用最新版本」后，调用 `syncCurrentDocFromServer({ force: true, silent: true })`（或直接用已拉取的最新数据更新 `currentDoc` 与 `lastSavedSnapshot`），清除 `pendingExternalUpdate` 与本地草稿缓存，提示“已应用最新版本”。
  - 用户点击关闭/取消时，仅关闭弹窗，保留本地编辑区内容与提示条（或允许稍后再对比）。

---

### Task 5: 全量编译与回归验证

- [ ] **Step 1: 后端全量测试**
  Run: `cd hellodoc-server && ./gradlew test`
- [ ] **Step 2: 前端构建与测试**
  Run: `npm --prefix hellodoc-client run build && node --test hellodoc-client/tests/*.mjs`
- [ ] **Step 3: 人工/浏览器端到端验收**
  在本地测试环境打开一篇文档 -> 点击「复制给 AI」 -> 通过 MCP `update_document` 更新该文档 -> 验证 Chrome 无需手动刷新即弹出提示条 -> 点击「对比并应用」查看 Diff -> 确认应用成功 -> 打开历史版本验证可回退至 AI 修改前版本。
