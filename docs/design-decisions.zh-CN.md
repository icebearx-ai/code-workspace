# Code Workspace 设计决策记录

本文记录 Code Workspace 的稳定设计决策、被否决方案和必须长期保持的边界。它用于防止后续开发只看到局部实现而重新引入已经排除的设计。

最近整理：2026-12-09

本次沉淀范围：

- 用 SessionStart 静态说明替代由 Code Workspace 管理的 `AGENTS.md` / `CLAUDE.md`；
- 完成 SessionStart Hook 的安装、更新、诊断和旧资产迁移；
- 将项目处理收敛为按任务渐进作用域；
- 删除全量 `context` 命令和全量默认项目校验；
- 将 `project show` 明确为定向查询，不是搜索命令；
- 统一未注册项目的恢复路径；
- 将权限操作改为项目级，并提供显式 `--all`；
- 将公开 Agent 工具目录改为 Adapter 驱动；
- 将 Agent 注册项目的数据传输改为临时文件与 `--projects-file`；
- 撤回多余的 getting-started / select-project Skill，只保留必要的流程 Skill。

## 维护规则

- 当前状态以本文和 `docs/cli-architecture.md` 为准；实现变化必须同步更新相应决策。
- 已接受决策不要静默改写。若方向变化，新增一条决策并在旧条目中标记“被 ADR-XXX 取代”。
- `CHANGELOG.md` 记录“这次改了什么”；本文记录“为什么这样设计，以及以后不能怎样”。
- 影响 CLI 行为的变更还需要同步更新测试、命令 registry、用户文档和托管 Agent 资产。
- 任何新设计都不得违反文末的全局不变量。

## 决策索引

| ID | 状态 | 决策 |
| --- | --- | --- |
| ADR-001 | 已接受 | 产品范围限定为多项目发现、项目状态校验和分支对齐 |
| ADR-002 | 已接受 | 按任务渐进处理项目，不属于当前任务的项目不进入作用域 |
| ADR-003 | 已接受 | SessionStart、Skill、CLI、Doctor 分层承担不同职责 |
| ADR-004 | 已接受 | `AGENTS.md` 归用户所有；SessionStart 只注入静态使用说明 |
| ADR-005 | 已接受 | `project show` 不是搜索命令；未注册项目通过绝对路径和 add-projects 恢复 |
| ADR-006 | 已接受 | 工作前只定向校验目标项目；分支协调后使用 update-latest 作为最终门 |
| ADR-007 | 已接受 | 权限操作默认按项目执行，全量授权必须显式使用 `--all` |
| ADR-008 | 已接受 | `project add` 全量校验注册表不变量，只运行时校验新增项目 |
| ADR-009 | 已接受 | 公开 Agent 工具目录由真实 Adapter 注册表反向生成 |
| ADR-010 | 已接受 | Agent 注册项目使用临时文件与 `--projects-file`，不使用 PTY stdin |
| ADR-011 | 已接受 | 只保留 add-projects 和 resolve-branch 两个流程 Skill |
| ADR-012 | 生命周期命令被 ADR-013 取代 | SessionStart Hook 由 update/doctor 生命周期管理并提供旧资产迁移 |
| ADR-013 | 已接受 | 共享声明与安装分离 |
| ADR-014 | 已接受 | `profile apply` 是选择与分支原语之上的显式编排层 |

---

## ADR-001：限定产品范围

**状态：** 已接受

**决策**

Code Workspace 只负责：

- 多项目注册与项目发现；
- 当前任务相关项目的校验；
- 注册分支与实际分支的对齐；
- 与这些能力直接相关的 Agent 指令、Hook、Skill 和目录授权。

**明确不负责**

- 生产代码编辑、测试、构建和发布；
- Git 冲突处理、分支创建、stash、reset、rebase；
- 全量网络同步；
- OpenSpec 文档生命周期；
- AI Session 监控、插件运行时、扩展市场。

**后果**

新增需求只有在能够说明它如何服务于“项目发现、项目校验或分支对齐”时才属于本产品。其他能力应留在对应 Agent、项目仓库或外部工具中。

---

## ADR-002：按任务渐进处理项目

**状态：** 已接受

**决策**

一次任务只处理用户明确涉及或能够明确归属的项目：

1. 先用现有上下文判断目标项目；
2. 无法判断时才列出注册表元数据；
3. 选定项目后冻结作用域；
4. 只校验选中项目；
5. 不读取、验证、修复或评论无关项目。

SessionStart 不得扫描全部项目。全 Workspace 检查只能由用户或 Agent 显式运行 `doctor`。

**被否决方案**

- 每次会话启动时检查所有项目；
- 任意项目有问题就阻断所有任务；
- 无参数 `project verify` 默认检查全部项目；
- 通过一个全量 `context` 命令把所有项目状态注入模型上下文。

**后果**

普通任务不会因为无关项目的分支、目录或权限问题失败。需要全局健康视图时必须显式请求。

---

## ADR-003：Agent 集成职责分层

**状态：** 已接受

**决策**

| 层 | 职责 |
| --- | --- |
| SessionStart Hook | 描述 Code Workspace 怎么使用，提供静态原则和边界 |
| Skill | 描述需要多步判断或交互的详细流程 |
| CLI | 提供稳定、可定向、可验证的操作工具 |
| Doctor | 提供显式的全 Workspace 维护诊断 |

SessionStart 只调用输出静态说明的 `codew hook session-start` 子命令，不扫描项目，不报告当前项目、分支、权限或健康问题。

**被否决方案**

- SessionStart 动态注入全部项目状态；
- 把所有流程都写进 SessionStart；
- 让 CLI 替 Agent 决定项目作用域；
- 让普通 Skill 隐式执行 Workspace 全量诊断。

**后果**

规则只维护一次，流程只放在真正需要多步编排的位置，CLI 保持可测试和可复用。

---

## ADR-004：`AGENTS.md` 归用户所有

**状态：** 已接受

**决策**

- Code Workspace 不生成、不覆盖、不托管用户的 `AGENTS.md`；
- `CLAUDE.md` 同样不由 Code Workspace 生成；
- SessionStart 承担原内置 Workspace Guard 的“使用方法”职责；
- 只有旧版本明确记录为托管的 `AGENTS.md` / `CLAUDE.md`，才允许在指纹可验证时迁移清理；
- 用户自己创建的 `AGENTS.md` 永远保持用户所有权。

**被否决方案**

- 用 Code Workspace 管理的 `AGENTS.md` 注入 Agent 指令；
- 在 `update` 中覆盖或删除用户的 `AGENTS.md`；
- 同时维护 SessionStart 和生成的 `AGENTS.md` 两份规则来源。

**后果**

用户可以使用 `AGENTS.md` 表达自己的项目约定，不与 Code Workspace 的托管规则冲突。

---

## ADR-005：项目发现与未注册项目恢复

**状态：** 已接受

**决策**

- `codew project list --json` 用于项目归属不明确时的注册表发现；
- `codew project show <name> --json` 只用于确认已经选定的已注册项目；
- `project show` 必须提供项目名，必须拒绝缺参，且不是模糊搜索命令；
- 如果名称已知但项目未注册，返回 `PROJECT_NOT_FOUND`，remediation 必须要求：
  1. 询问用户项目的绝对路径；
  2. 使用 `codew-add-projects` 注册；
  3. 不猜路径，不替换成其他项目；
- 不能拿未注册名称直接调用 `project show` 反复试错。

**被否决方案**

- 把 `project show` 当作模糊搜索；
- Agent 根据目录扫描猜测项目；
- 遇到未注册项目时自动挑选一个相似注册项目；
- 在没有绝对路径时自动创建项目记录。

**后果**

未知归属和未注册项目被明确区分，恢复动作唯一且可验证。

---

## ADR-006：项目工作前的分支流程

**状态：** 已接受

**决策**

目标项目开始工作前：

1. 使用 `project verify <name...> --json` 定向校验；
2. 遇到 `PROJECT_BRANCH_MISMATCH` 时进入 `codew-resolve-branch`；
3. 分支 Skill 只负责分支协调和 `project branch verify`；
4. 分支一致后对通过校验的目标项目统一执行 `project branch update-latest <name...> --json`，由命令自行读取并执行 `allowUpdateLatest` 策略；
5. `update-latest` 是项目工作前的最终状态门；
6. 不再追加整体项目校验或 Workspace 校验。

**被否决方案**

- Agent 自行决定使用哪个分支；
- 分支不一致时自动 reset 或 stash；
- 分支恢复后再次全量校验所有项目；
- 用 `doctor` 代替目标项目的工作前门禁。

**后果**

项目工作前的状态检查保持定向、可解释和可回滚。

---

## ADR-007：目录权限按项目授权

**状态：** 已接受

**决策**

- `permissions apply <name...>` 只处理指定项目；
- `permissions apply --all` 是唯一全量授权入口；
- 项目名与 `--all` 同时出现必须失败；
- 既没有项目名也没有 `--all` 必须失败；
- `project add` 和 `project remove` 继续只授予或撤销本次项目操作的目录；
- 普通 `update` 不修改授权。

**被否决方案**

- 无参数 `permissions apply` 默认授权全部项目；
- 新项目注册时重新授权所有历史项目；
- 因为项目未注册就自动撤销额外目录授权。

**后果**

权限变更保持任务级作用域，不会因一次局部操作扩大访问面。

---

## ADR-008：`project add` 的校验边界

**状态：** 已接受

**决策**

`project add` 分为两类校验：

- 全量注册表不变量：schema、字段完整性、名称唯一、路径唯一、路径嵌套、Workspace 重叠；
- 目标项目运行时校验：仅针对本次新增项目的 Git/worktree、存在性、真实路径和注册分支。

已有无关项目的分支不一致、路径暂时不可访问或其他运行时漂移不得阻断新增项目。

**被否决方案**

- 新增项目时重新执行全量 `validateProjects`；
- 因为历史项目问题拒绝合法的注册表更新；
- 为避免失败而跳过注册表级唯一性和嵌套检查。

**后果**

注册表一致性仍然受到保护，同时单个项目操作不会被无关项目阻塞。

---

## ADR-009：Agent 工具目录由 Adapter 驱动

**状态：** 已接受

**决策**

- 公开工具目录由 `src/core/command-adapters/index.js` 中实际注册的 Adapter 反向生成；
- 当前公开工具为 `claude`、`codex`、`cursor`、`windsurf`、`gemini`、`deepseek`；
- 未实现 Adapter 的名称不能通过 CLI 工具校验；
- `--tools all` 只选择真实 Adapter；
- 旧 state 中的无 Adapter 工具由 `doctor` 报告，并由 `update` 清理。

**被否决方案**

- 维护一份包含未来工具名称的大列表；
- CLI 接受没有 Hook、Skill 或权限实现的工具；
- 在初始化中静默跳过未实现工具并仍报告成功。

**后果**

工具选择与实际集成能力一致，不再产生“选择成功但没有适配”的虚假状态。

---

## ADR-010：Agent 注册项目的数据传输

**状态：** 已接受

**决策**

- `codew-add-projects` 使用 Agent 原生文件写入能力创建临时 JSON；
- 注册命令使用 `project add --projects-file <path> --yes --json`；
- 不使用 `--stdin`、heredoc、`echo |`、`printf |` 或 shell 重定向传递大 JSON；
- `project add --stdin` 仅保留给非 TTY 管道自动化；
- stdin 是 TTY 时立即返回 `PROJECT_STDIN_TTY_UNSUPPORTED`，不等待 EOF；
- 传输失败后不得换一种 shell 传输方式反复重发。

**背景**

PTY 的 canonical 行缓冲可能截断大 JSON，导致 Agent 长时间等待或重复重试。

**后果**

注册流程稳定、可重试，并且失败时保留明确输入文件供诊断。

---

## ADR-011：只保留必要的流程 Skill

**状态：** 已接受

**决策**

当前只保留：

- `codew-add-projects`：显式路径下的项目检查、注册和授权；
- `codew-resolve-branch`：分支不一致的详细协调流程。

不再维护 `codew-getting-started` 或 `codew-select-project`。

项目发现、工作前校验顺序和未注册项目提示由 SessionStart 静态说明承担；CLI 提供稳定命令；Doctor 提供显式全量诊断。

**被否决方案**

- 用一个通用 getting-started Skill 重复 SessionStart 规则；
- 新增 select-project Skill 包装已有的 list/show/verify 流程；
- 让多个 Skill 同时声明项目选择规则。

**后果**

Skill 数量少、触发明确、内容专注；规则只有一个权威来源。

---

## ADR-012：SessionStart Hook 的生命周期与迁移

**状态：** 已接受

**决策**

- SessionStart 入口固定为 `codew hook session-start --format <format>`；
- 该子命令只输出静态使用说明，不发现 Workspace、不读取配置、不扫描项目、不报告状态；
- 不在 Workspace 中安装 SessionStart 脚本，避免与用户 `scripts/` 目录重名或被本地修改破坏；
- Claude Code 与 Codex 的 SessionStart 都使用 `hookSpecificOutput` 包装，并在其中提供 `hookEventName` 和 `additionalContext`；
- `init` 安装 Hook，`update` 修复和升级 Hook，`doctor` 报告缺失、过期和无效 Hook；
- 合并 Hook 时保留用户自己的条目；
- 取消选择工具时只删除 Code Workspace 管理的 Hook；

**后果**

Hook 行为随全局 CLI 升级，不依赖项目内脚本；SessionStart 因此要求 Hook 执行环境能够找到 `codew` 命令。旧的 Workspace 脚本不再参与运行时，只保留可验证迁移。

---

## 变更检查清单

修改 Hook、Skill 或 CLI 前，逐项确认：

1. 这个变更是否仍只服务于项目发现、项目校验或分支对齐？
2. 它是否会扫描、校验、报告或修改当前任务无关的项目？
3. 它应在 SessionStart（静态原则）、Skill（多步流程）还是 CLI（稳定工具）中实现？
4. 它是否重复了另一个层已经声明的规则？
5. 它是否要求显式项目作用域；如果没有，为什么可以安全执行？
6. 它是否把全量操作伪装成默认行为？
7. 它是否绕过事务、确认、后置验证或回滚？
8. 它是否需要新增 ADR 或取代既有 ADR？
9. 是否需要同步更新 README、流程文档、CLI 架构、用户指南、Skill、manifest 和测试？

如果某个变更让普通任务开始处理无关项目、让 SessionStart 重新承担动态状态检查，或让 CLI 猜测项目路径，应当停止实施并重新设计。

## 全局不变量

以下规则优先于任何局部实现便利：

1. 不猜测项目路径、项目归属或分支。
2. 不得为当前任务无关的项目执行读取、校验、修复或权限变更。
3. SessionStart 只调用静态 `codew hook session-start` 子命令提供使用说明，不扫描项目、不读取 Workspace 状态、不报告状态。
4. `AGENTS.md` 和 `CLAUDE.md` 不由 Code Workspace 生成。
5. `context` 命令不存在；全量诊断只能通过显式 `doctor`。
6. `project show` 必须提供项目名，不能作为搜索命令。
7. `project verify` 必须提供目标项目名。
8. 未注册项目必须询问绝对路径并使用 `codew-add-projects`。
9. 全量权限操作必须显式使用 `permissions apply --all`。
10. CLI 工具目录必须来自真实 Adapter。
11. Agent 注册项目必须使用临时文件与 `projects-file`，不得使用 PTY stdin。
12. 分支协调后以 `project branch update-latest` 作为项目工作前的最终门。
13. `profile use` 只写本机选择；只有显式 `profile apply` 可以批量切换分支并安装。

## ADR-013：共享声明与安装分离

**状态：** 已接受；取代 ADR-012 的 update 命令职责，并补充 ADR-002 的显式维护入口。

- `codew.json` 是团队配置源，`.codew/local.json` 仅保存成员自己的绝对路径；YAML 为兼容投影，state 为本机安装基线。
- init 创建、调整或迁移声明后尝试安装；install 无向导应用已有声明，不修改声明。update 仅保留弃用转发，编辑选项改用 init。
- install 是用户明确请求的全工作区配置维护，允许检查全部声明项目并补齐已绑定项目授权；普通任务的定向项目作用域保持不变，不自动撤销额外授权。
- 精确 CLI 版本包含预发布后缀。安装不自动升级 CLI、不 clone、不 fetch、不切换分支。
- 项目添加、删除及 accept-actual 写共享声明；project bind 仅设置本机路径，允许在首次安装前使用。
- 生成计划统一覆盖所有 Agent Skills、Hook 和兼容配置，使用同一工作区写锁和事务，最终记录成功摘要。
- init 保存配置与安装失败分别报告；共享配置成功保存后允许通过 install 重试。
- 未知生成物修改报冲突；纯生成文件精确忽略，已有用户混合配置不自动隐藏，不修改 Git 索引。

---

## ADR-014：`profile apply` 是显式编排层

**状态：** 已接受；补充 ADR-013，并保持 ADR-001、ADR-006 的 Git 安全边界。

- `profile use` 继续只更新 `.codew/local.json` 的 `activeProfile`，永远不切换 Git 分支。
- `profile apply <name>` 从目标 profile 自动推导项目集合，先完整预检，再复用 `project branch use-registered` 的原语切换所需分支，验证分支一致后写入本机选择并执行 `install`。
- 预检至少覆盖绑定、路径、worktree 干净状态、目标本地分支或显式远程获取策略、注册表不变量和 install 计划；预检失败时不切换分支、不写选择、不执行 install。
- 批量分支切换不承诺跨仓库原子性，但必须完整报告成功、跳过和失败项目；出现项目失败时停止后续 install 并保留已发生的外部效果。
- `profile apply` 不自动执行 `project branch update-latest`，不执行 stash、reset、rebase、非 fast-forward merge，也不处理冲突。
- `--dry-run --json` 必须展示目标 profile、项目计划、预检结果、分支动作和 install 预览，且不写文件、不切分支、不 fetch。

**被否决方案**

- 让 `profile use` 隐式切换所有项目分支；
- 为 `profile apply` 单独实现一套 `git switch` 规则；
- 预检失败后仍然部分切换；
- 切换失败后继续 install 或伪造完整成功；
- 把 `update-latest` 合并进 profile 激活流程。

**后果**

用户保留逐项目验证和修复的稳定原语，同时获得无需手工枚举项目名的便捷入口；两个入口共享同一套安全规则和可解释结果。
