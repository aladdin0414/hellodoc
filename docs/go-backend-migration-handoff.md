# Java 后台迁移 Go：交接文档

> 快照日期：2026-12-05。交接基准为分支 `codex/go-backend-rewrite` 的提交 `6e47ea9`；开始工作前以实际 Git 状态和源码为准。本文件创建于该提交之后，可能尚未提交。

## 目标与当前结论

将 `hellodoc-server` 的 Java 后台完整重写为 Go，保持前端不变，并兼容现有桌面端、MCP bridge、数据库、文件、配置、协议和部署。Java 是现有行为的对照基准。迁移完成并通过全量验收前，Java 仍是默认后台；目前的 Go 服务**不能替代 Java 或用于生产切换**。

当前已完成 Go 基础服务和认证基础切片：系统信息、密码编码、JWT、账户与角色查询、登录、注册、刷新轮换、注销，以及针对这些能力的对照设施。认证不等于完整权限系统：绝大多数业务接口、完整 RBAC、MCP 凭据、WebSocket、存量库升级和客户端流程仍待迁移或验证。

接手 AI 应按已确认的 Superpowers 工作方式继续：将工作拆成可独立验收的任务；先建立行为基准和测试，再由子代理顺序实现；每项完成后由独立代理检查规格与质量，处理问题后复审。当前代码库和用户数据必须作为已有工作保留。

## 接手第一步

1. 在仓库根目录检查 `git status --short --branch`、`git log --oneline -15`，确认没有新增的用户改动或后续提交。本快照时本地分支比 `origin/codex/go-backend-rewrite` **领先 3 个提交**，最后为 `6e47ea9`；远端不一定包含本文件或全部最新代码。两个未跟踪的 `scripts/migration/__pycache__/` 和 `tests/migration/__pycache__/` 在快照时已存在，不要擅自清理。若在另一台机器或新 checkout 工作，先确认交接范围和最新提交；不要假定远端已同步。
2. 阅读根目录 `AGENTS.md`、[原设计](superpowers/specs/2026-11-25-go-backend-rewrite-design.md)、[总体路线](superpowers/plans/2026-11-25-go-backend-rewrite.md)和[认证上线门槛](migration/auth-rollout.md)。总体路线的复选框没有随实现同步，不能把它当作实时进度。
3. 对照[契约清单](migration/contracts.tsv)、Java 与 Go 当前实现及测试，挑选下一条业务链路；先写可执行的切片计划，明确入口、权限、数据副作用、测试和未决差异，再实施。`contracts.tsv` 的 `identified` 只是源码已识别，`baseline` 也不代表完全兼容。旧的 [API 候选表](go-migration/api-candidates.md) 来自未经全面核对的 OpenAPI 快照，仅作线索。
4. 阅读 [Go 服务源码](../hellodoc-go/)与 [Java 后台](../hellodoc-server/)，以代码和新运行的测试结果确认状态。`hellodoc-go/README.md` 开头仍是早期系统信息原型说明，声称认证未迁移，**已经过时**；其中的隔离系统信息对照步骤仍可作参考，使用前核对脚本与当前代码。

## 现有实现与入口

| 内容 | 位置 | 状态与边界 |
| --- | --- | --- |
| Go 运行入口、配置、路由 | `hellodoc-go/cmd/hellodoc/`、`hellodoc-go/internal/server/` | 服务仍是不完整迁移版本。认证需显式设置 `HELLODOC_GO_AUTH_ENABLED=true`；读取 DB 和 JWT 配置的实际规则见源码。 |
| 系统信息 | `hellodoc-go/internal/systeminfo/` | 已与隔离 Java 实例对照部分方法、跨域和响应；TRACE、自定义方法及其他未测场景有差异。 |
| 身份认证 | `hellodoc-go/internal/auth/` | 已实现 bcrypt/SHA-256、JWT、PostgreSQL 账户角色查询、登录注册、Bearer、刷新和注销。具体证据见同目录测试。 |
| Java 迁移依据 | `hellodoc-server/src/main/` | Controller、Service、Security、Entity、SQL、Flyway、MCP、WebSocket、配置和定时任务共同定义行为。 |
| 对照与夹具 | `scripts/migration/`、`tests/migration/` | 包括系统信息比较、临时 PostgreSQL 夹具、认证对照及测试。对照工具有固定适用范围，不能把通过等同于所有接口兼容。 |
| 本地阶段报告 | `.superpowers/sdd/2026-11-25-go-auth-foundation/` | 本机有任务报告、复审记录和进度账本；该目录由工具忽略，**不随 Git 交接**。如不存在，以提交历史、测试和本文件中的关键结论为准。 |

Go 的登录、刷新和注销共享 PostgreSQL advisory 锁协议：登录取账户共享锁；轮换及匿名注销依次取账户共享锁、family 锁及必要的行锁；账户级注销取账户排他锁。任何新增会话写入路径都要检查该顺序。Java 不使用此协议；Java、Go 同时写同一库的并发安全尚未验证。

## 已知差异和上线阻塞

以下是已观察到或静态审查发现的边界，不应默默视为等价；维护 [auth-rollout.md](migration/auth-rollout.md) 及契约清单，按真实行为和业务决定处理：

- **身份重用：阻止生产切换。** 旧 access token 仅以用户名关联账户；如果用户名在旧票到期前被分配给新账户，旧票可能获得新账户身份及角色。上线前须验证所有账户管理路径阻止该时间窗内重用，或设计兼容的不可变账户标识和旧票退役方案。尚未完成实际账号替换复现。
- **刷新复用：有意的安全差异。** 隔离 PostgreSQL 实测，Java 检测旧 refresh token 重放后返回 1005，但抛出异常导致会话族撤销回滚，活跃子票仍可刷新；Go 在返回错误前提交同 family 撤销。不要将该项标为 Java 行为等价。
- **跨账户注销：有意的安全差异。** 当 Bearer 属于 A 而正文 refresh token 属于 B，Java 实测会影响 A 的会话和正文指向的 B family；Go 限定为 A 的会话。访问令牌本身仍有效至过期。
- **认证解析及边界：** Go 限制认证请求体 64 KiB，Java 对更大的样例仍处理；极深 JSON 和超长数值的 Jackson/Go 解码限制尚未对齐。Go 的 JWT 算法、必要声明、刷新 ID 等检查严于 Java；缺失账户时 Java 实测返回 500，Go 返回 401。系统信息 TRACE、自定义方法及其他语言/媒体类型等仍有未覆盖或已知差异。
- **数据库与切换：** Go 尚未独立覆盖 Java 的空库初始化、初始管理员、Flyway 历史衔接、历史版本升级及恢复；已有存量数据和附件的真实升级/回滚未验收。不得重写既有 Flyway 历史来制造通过。
- **未验收范围：** 前端自动刷新队列、原生 fetch、桌面端、MCP bridge 的完整真实使用，MCP 专用 token、协作 WebSocket、权限切面与完整 RBAC、密码变更、管理员禁用、存储、AI、后台任务、部署切换，均不能凭认证单测宣称完成。

## 已有验证证据与复现

2026-12-05 在 `6c54bf1` 上独立复验，后续 `6e47ea9` 仅添加解析差异文档：

- `go test -race -count=1 ./...` 和 `go vet ./...` 通过；Python 常规迁移测试 36 项通过、2 项 Docker 选项用例跳过，之后单独启用夹具的 8 项全部通过，覆盖这两项。
- `scripts/migration/compare_auth.py` 在新建、相互独立的临时 PostgreSQL 16 上完成 160 个固定向量，涵盖 Java→Go、Go→Java、Java→Java、Go→Go 和中英文；在接收端还对公开系统信息接口分别提交原 access token 与损坏签名，检查验证器没有被绕过。向量只覆盖所列场景，不证明完整认证兼容。
- `TestRefreshRotationPostgres`、`TestLogoutScopePostgres` 的一次性 PostgreSQL 专项通过，覆盖会话状态、并发及回滚；与 Java 混写不在范围内。Java H2 合同测试用于补充，不能证明 PostgreSQL 特有行为。

开始前检查本机工具及端口，按本地环境和隔离约束运行；以下命令均从仓库根目录执行：

```sh
(cd hellodoc-go && go test -race -count=1 ./... && go vet ./...)
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests/migration
```

需要 PostgreSQL 证据时，先读 `scripts/migration/auth_fixture.py` 和相关脚本，确认 Docker 及 Java/Go 构建依赖可用；只运行会自行创建并核对归属的临时夹具。例如：

```sh
PYTHONDONTWRITEBYTECODE=1 python3 scripts/migration/test_auth_postgres.py TestRefreshRotationPostgres
PYTHONDONTWRITEBYTECODE=1 python3 scripts/migration/test_auth_postgres.py TestLogoutScopePostgres
PYTHONDONTWRITEBYTECODE=1 python3 scripts/migration/compare_auth.py
```

普通 `go test` 会跳过需要专用 PostgreSQL 夹具的测试。不能将跳过的测试算作通过；记录实际命令、结果及跳过原因。运行前确认现有数据和端口，运行后只清理本次明确拥有的进程和资源。

## 下一步建议与完成标准

1. 先处理或建立可执行验证方案，解决上述认证上线阻塞，并将已有有意差异与产品/安全决策对应起来。不要因自动对照通过就切换默认后台。
2. 按[总体路线](superpowers/plans/2026-11-25-go-backend-rewrite.md)规划数据库初始化与升级、权限以及知识库/文档主链路。先沿前端入口→HTTP/WebSocket/MCP→Java 业务规则→表和外部副作用建立清单与对照；逐条补足客户端和权限路径。适合先做哪个切片，由接手者依据源码依赖制定并记录。
3. 每个切片先在相互隔离的数据集上捕获 Java 成功、拒绝、异常、并发和数据副作用，再在 Go 实现；对结果做独立审查，记录测试未覆盖项。切片只在接口、错误、权限和持久化的验收证据齐全时标记完成。
4. 仅当全部后台能力、各客户端、数据升级与恢复、文件与外部集成、构建部署、回滚均通过验收，且所有兼容/安全差异已解决或明确决定，才可考虑由 Go 独立替换 Java。

## 本机数据保护

在本机启动测试服务、使用测试数据库或进行浏览器验证前，如存在 `.local/test-environment.md`，必须先阅读并遵循。该文件是本机私有配置，不随仓库分发；不要把其中凭据复制到交接产物。现有本机 UI 测试库包含需要保留的数据，不得清空、重建或删除卷；群晖正式服务和正式数据库不得用于测试。测试应使用可识别归属的临时容器、随机回环端口、合成数据和隔离环境变量；只停止或清理由本次操作创建且已确认归属的资源。
