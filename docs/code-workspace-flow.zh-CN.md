# Code Workspace 执行流程

本文描述 Workspace 的职责边界：管理多项目注册表和 Agent 安全集成，并与原生 OpenSpec 实现保持解耦。

长期设计决策、被否决方案和不可回退边界见 [`design-decisions.zh-CN.md`](design-decisions.zh-CN.md)。本文描述当前执行流程；两者冲突时，先按决策记录确认产品意图，再同步修正流程文档和实现。

## 核心原则

- Workspace 不安装、检测或调用其他 OpenSpec CLI。
- Workspace 不读取、创建、更新或归档 `openspec/` 下的记录。
- Workspace 的写入范围是 `codew.json`、`.gitignore`、`.codew/`、Workspace 自有 Agent 集成与权限配置。
- 项目生产代码只允许在已注册项目的 `location` 中修改；Workspace CLI 自身不执行生产代码修改。

## 初始化和维护流程

```mermaid
flowchart TD
    I[init 创建或编辑团队声明] --> C[保存 codew.json / 本机绑定]
    C --> P[统一安装器]
    S[install 读取已有声明] --> P
    P --> V[检查精确版本、绑定、项目分支和冲突]
    V --> T[事务应用生成物、Hook、授权、YAML 投影]
    T --> D[验证结果并提交本机 state]
    U[update 弃用别名] --> S
```

init 保存配置后安装失败会分别报告两个阶段。install 不修改共享声明、不交互、不获取仓库或切换分支；重复安装没有内容变化。


SessionStart Hook 调用静态 `codew hook session-start` 子命令注入使用说明；该子命令不发现 Workspace、不扫描项目，也不报告项目或分支状态。初始化和更新都不会创建或修改 `openspec/`；该目录中的已有记录始终由用户或外部工具负责。

## 项目注册流程

```mermaid
flowchart TD
    A[显式项目路径] --> I[一次只读采集<br/>逐项目隔离 inspect]
    I --> R[汇总有效记录与失败路径<br/>补全有效项目记录]
    R --> V[批量校验名称、真实路径和 Git 分支]
    V --> Q{确认写入?}
    Q -- 否 --> X[不修改]
    Q -- 是 --> W[原子更新项目配置文件]
    W --> P[同步 Codex writable_roots]
    P --> Z[重新加载并验证]
```

新工作区以 `codew.json` 保存团队项目声明、`.codew/local.json` 保存绝对路径。添加、删除和接受分支更新共享声明；`project bind <name> <path> --yes` 仅绑定本机路径。以下 YAML 仅为自动生成的兼容投影：

```yaml
# .codew/config.yaml
projects:
  ref: config-projects.yaml
```

```yaml
# .codew/config-projects.yaml
schemaVersion: 1
projects: []
```

旧工作区迁移读取实际引用并备份原文件；在旧格式中， `projects.ref` 可以引用同一 `.codew` 目录下任意安全的普通文件名；内联项目数组、路径逃逸、绝对路径、URL 和 glob 等引用形式不受支持。

关键命令：

```bash
code-workspace project inspect /absolute/path/to/project --json
code-workspace project add --projects-file /tmp/projects.json --yes --json
cat projects.json | code-workspace project add --stdin --yes --json
code-workspace project list --json
code-workspace project verify "<project-name>" --json
```

Claude Code 使用 `/codew:add-projects`；Codex 使用 `$codew-add-projects`。两者都要求用户给出显式路径，不得根据对话猜测。采集阶段逐项目报告失败并继续；写入阶段只接收用户确认的有效记录，并通过 `project add --projects-file` 在同一事务内完成注册与授权。`project add` 全量检查注册表不变量，但只校验新增项目自身的运行时状态，不会因无关项目的分支问题失败。`--stdin` 仅用于非 TTY 的管道自动化；PTY 行缓冲可能截断大 JSON，因此 Agent 工作流必须使用原生文件写入能力创建临时文件。

## 项目选择与工作前校验

普通开发任务必须按需选择项目，而不是在会话开始时处理全部项目：

```bash
code-workspace project list --json
code-workspace project show "<project-name>" --json
code-workspace project verify "<project-name>" --json
```

`project list` 和 `project show` 只读取注册表，不检查 Git 状态。`project show` 必须提供已注册项目名，不承担搜索职责。`project verify` 必须指定目标项目，只检查这些项目；全 Workspace 诊断只能显式运行 `doctor`。选定项目后冻结作用域，不检查或报告无关项目。

如果所需项目尚未注册，Agent 必须停止代码工作，询问用户该项目的绝对路径，并提示使用 `codew-add-projects` 添加。不得猜测路径、使用 `project show` 搜索猜测名称，或替换成另一个项目。

## 业务切换快捷流程

`profile use` 保持“只选择、不切换 Git 分支”的原语语义。需要一次完成业务激活时，使用显式编排命令：

```bash
code-workspace profile apply business02 --dry-run --json
code-workspace profile apply business02 --yes --json
```

`profile apply` 从目标 profile 自动取得项目集合，先执行完整预检，再按现有 `project branch use-registered` 规则切换分支、验证分支、写入本机 `activeProfile` 并执行 `install`。预检失败时不修改分支和选择；切换阶段出现项目级失败时保留已发生的外部效果、停止后续 install，并返回逐项目结果。该命令不自动执行 `project branch update-latest`，也不提供 stash、reset、rebase 或冲突处理。

## 分支不一致恢复

```mermaid
flowchart LR
    M[PROJECT_BRANCH_MISMATCH] --> I[project branch inspect<br/>注册分支/实际分支]
    I --> C{用户明确选择}
    C -->|使用注册分支| USE[project branch use-registered]
    C -->|接受实际分支| ACCEPT[project branch accept-actual]
    C -->|自行处理| MANUAL[人工处理 Git 或注册状态]
    USE --> BV[project branch verify name]
    ACCEPT --> BV
    MANUAL --> BV
    BV -->|分支一致| U[project branch update-latest]
    BV -->|仍不一致| STOP[保持停止]
    U -->|PROJECT_BRANCH_MISMATCH| I
    U -->|fastForwarded: true| REFRESH[丢弃更新前上下文<br/>重新读取项目文件和指令]
    U -->|disabled / already-latest| CONTINUE[继续项目工作]
    U -->|其他失败| STOP
    REFRESH --> CONTINUE
```

```bash
code-workspace project branch inspect "<project-name>" --json
code-workspace project branch use-registered "<project-name>" --allow-remote --yes --json
code-workspace project branch accept-actual "<project-name>" --yes --json
code-workspace project branch verify "<project-name>" --json
code-workspace project branch update-latest "<project-name>" --json
```

注册分支是 Workspace 期望状态，实际分支是目标 Git worktree 的观测状态，出现不一致时由用户选择方向。使用注册分支默认要求干净 worktree 和已存在的本地分支；`--allow-remote` 可从唯一已有远程跟踪分支创建本地 tracking 分支；`--remote <name>` 经确认后仅 fetch 指定远程的注册分支。接受实际分支只原子更新目标注册记录。两条协调命令都检查计划漂移并验证结果；分支 Skill 以 `project branch verify` 只确认分支一致性，然后由 Agent 对通过校验的目标项目统一调用 `project branch update-latest`，并以该结果作为项目工作前的最终状态门。该命令自行读取并执行 `projects[].allowUpdateLatest`，Agent 不读取配置来决定是否调用。发生 fast-forward 时丢弃更新前上下文并重新读取项目文件和指令；跳过更新时直接继续。不再在分支协调后或 update-latest 后追加项目或 Workspace 整体验证。

## 责任边界

| 层次 | 负责内容 |
| --- | --- |
| Workspace CLI | 项目发现、定向项目验证、经确认的安全分支协调、显式 profile apply 编排、定向权限、显式 Doctor |
| SessionStart Hook | 静态 Code Workspace 使用说明，不处理项目状态 |
| Workspace Skill | 项目注册和分支不一致恢复的详细流程 |
| 用户或外部工具 | `openspec/` 记录的创建、编辑、同步、归档和删除 |
| 各项目仓库及用户 | 生产代码、测试、构建、分支创建、网络同步、脏 worktree 处理和冲突解决 |

## 不变量

- 不得猜测项目路径、项目归属或分支。
- 普通 Hook、Skill 和 CLI 流程不得扫描、验证或报告与当前任务无关的项目。
- AI/Agent 不得直接编辑 `.codew/config.yaml`、`projects.ref` 所引用的项目文件或权限文件；用户应编辑共享声明或本机绑定，不修改派生文件。AI/Agent 的配置写入必须通过受支持的 CLI。
- 不得把独立的 `openspec/` 存储隐式绑定到 Workspace。
- Workspace 初始化、更新和 Doctor 不依赖其他 OpenSpec 包或可执行文件。
- Workspace 不读取或写入 `openspec/`。
- Workspace CLI 不编辑生产代码，不创建分支，不执行 stash/reset，也不处理 Git 冲突；仅对 `allowUpdateLatest: true` 的项目执行 upstream fetch 和 fast-forward。新注册项目默认显式写入该字段为 `true`。
