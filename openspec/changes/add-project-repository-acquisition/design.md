## Context

方案基于当前 `0.1.0-beta.7` 实现，讨论和文件检查日期为 2026-12-10。本变更只提供实施计划，尚未修改运行代码。

| 当前实现 | 实施影响 |
| --- | --- |
| `workspace-manifest.js` 只接受 schemaVersion 1 和内联 projects 数组 | 增加 v2 引用结构，保留 v1 读取 |
| `effective-config.js` 将 manifest.projects 与本机路径直接合并 | 引入当前业务解析，继续输出现有逻辑 projects 数组 |
| `config.js` 的共享格式分支绕过旧 projects.ref；`resolveProjectConfigPath` 返回生成 YAML 路径 | 将权威项目源定位与兼容投影定位拆开，不能直接将投影路径函数改成源文件路径 |
| `saveSharedConfiguration` 根据当前 projects 重建 local.projects | 必须保留其他业务的绑定和本机业务选择，否则切业务或删除项目会丢数据 |
| `installer.js` 规划时遇到缺绑定立即报错，apply 阶段将 local.json 当作只读输入 | 获取阶段先持久化绑定，再重新规划产物事务；不可在既有 apply 中间修改绑定 |
| `project add` 在输入解析阶段要求 location，立刻检查 Git | 分离纯输入解析、远程来源解析、目录获取和落地后验证 |
| `project-bindings.js` 直接查询 manifest.projects | 改为查询当前业务的声明，同时保存全局项目绑定 |
| `validation.js` 禁止项目与工作区互相包含 | 保留此规则，默认在工作区同级目录获取项目 |
| `project-configuration.js` 已有配置与权限事务；分支命令已有 fetch/切换/部分失败报告 | 复用现有事务及分支入口，不在 install 中实现第二套分支切换 |

## Goals / Non-Goals

**Goals:**

- 团队共享多份业务项目配置，个人选择业务不修改共享声明。
- 本地添加自动绑定；远程添加获取并绑定；install 为当前业务补齐缺失仓库。
- 路径和凭据不进入共享配置；重复安装不改变已有仓库 HEAD、分支和未提交修改。
- 在部分 clone 成功、网络失败、配置事务失败和进程中断后提供可验证的重试路径。
- 保留旧格式读取、批量添加原子性、定向项目检查和声明/绑定/产物三层分工。

**Non-Goals:**

- 第一版不管理并行多业务 worktree、commit 锁定、自动 npm/maven 安装、自动执行项目脚本、递归 submodule 获取。
- 不提供修改业务选择即自动切换所有分支的组合命令；不改变 `update-latest` 策略。
- 不新增自定义克隆根目录设置；个人任意现有目录通过 bind 支持。
- 不承诺两个业务引用同一个工作目录时可同时运行不同分支；并行开发可先使用独立工作区及独立绑定。

## Decisions

### 1. 配置结构与版本

新建/显式迁移后使用 v2 主声明，省略其他既有字段的示例：

```json
{
  "schemaVersion": 2,
  "codewVersion": "<实现发布的精确版本>",
  "workspace": { "name": "team", "uuid": "<保留现有 UUID>", "language": "zh-CN" },
  "tools": ["claude", "codex"],
  "projects": {
    "defaultProfile": "business01",
    "profiles": {
      "business01": { "ref": "codew-projects/business01.yaml" },
      "business02": { "ref": "codew-projects/business02.yaml" }
    }
  }
}
```

引用文件使用 YAML schemaVersion 1，其 projects 记录包含 `name/repository?/branch/type/context/allowUpdateLatest?`，不允许 location。业务间可有不同项目集合、分支、上下文与更新策略；不引入隐式继承、合并或覆盖规则。

本机文件升级为 schemaVersion 2，增加可选 `activeProfile`，保留全局 `projects: { [name]: { location } }`。缺少 activeProfile 时使用团队 defaultProfile；已保存的业务不存在时报错，不悄悄回退到默认业务。v1 本机文件仍可读取，首次本机写操作升级，不改变共享声明。

项目名是同一工作区内稳定身份：不同业务中的同名项目表示同一仓库，使用同一个绑定；显式 repository 存在冲突时拒绝，缺失 repository 不意味着声明了另一个来源。仓库身份只做保守、可解释的 URL 归一化，不把未知 SSH alias 或不同端口强行当成同一来源。需要两个不同仓库时使用不同项目名。

替代方案：继续仅支持一个 projects.ref 会使个人业务选择污染共享 Git；为所有项目引入全局 catalog 和 profile 覆盖增加合并复杂度。第一版选择完整业务文件和稳定项目名，降低迁移成本。

### 2. 统一配置解析和写入

新增 `core/project-profiles.js`：

- `resolveProjectProfile(root, options)`：返回业务名、权威源路径、项目声明、源指纹；v1 内联项目映射为虚拟 default 业务。
- `loadProfileCatalog(root)`：读取/验证全部登记业务，用于同名来源冲突、引用完整性和跨业务修改检查。
- `plan/saveProfileProjects(...)`：只写当前业务的项目文件；v1 仍写内联数组。
- `plan/applyProfileSelection(...)`：仅写本机选择，不写共享默认项，不操作 Git。

`effective-config.js` 合并当前业务声明与全局绑定，仍输出供现有验证、权限和分支模块使用的 `config.projects`。源元数据作为独立上下文传递，禁止把 profile/ref/sourcePath 混入会被序列化成共享项目字段的对象。

`config.js` 保留旧格式解析和按域读取。language/identity 不依赖所有仓库可用；定向项目命令只检查目标项目的 Git 状态。全量格式/引用校验与 Git 校验分开。新增 `resolveProjectSource`，保留 `resolveProjectConfigPath` 的投影语义并审计所有调用。

`shared-configuration.js`、`project-configuration.js` 和 `project-branch.js::applyAcceptActual` 的事务目标改为实际源文件 + local + 投影 + state + 权限文件。必须保存/校验业务选择与源指纹。写当前业务时不重建或清空其他业务绑定。

移除项目只修改当前业务，并移除当前业务所需授权；其他业务仍引用该项目则保留绑定。最后一个业务引用也移除时可在同一事务移除绑定，始终保留 Git 目录。profile use 只改变选择；安装授予当前业务所需权限，沿用现有额外授权告警，不宣称自动撤销了所有旧业务权限。

### 3. 命令合同

| 命令 | 行为 |
| --- | --- |
| `profile list` | 展示所有配置集，分别标记团队默认、本机选择、上次安装业务 |
| `profile show [name]` | 展示指定/当前业务的声明及来源，读取不要求本机仓库齐备 |
| `profile use <name> --yes` | 只保存本机选择；报告需要分支协调/安装；v1 仅有虚拟 default |
| `profile create <name> [--from <profile>] --yes` | v2 下创建空业务或复制声明，登记引用；不切换当前业务，不复制本机路径 |
| `profile import <name> --file <path> --yes` | 显式导入旧项目 YAML/新业务 YAML，事务写入新共享文件和目录映射；location 拆入本机绑定，冲突不覆盖 |
| `project add <path-or-url> ... --yes` | 当前业务登记并绑定项目；URL 模式先克隆当前声明分支；支持 `--branch`、`--repository`、`--remote` |
| `project repository set <name> <url> --yes` | 补充/修改当前业务来源，不修改本机 Git remote、不克隆；跨业务同名来源冲突则失败并指出文件 |
| `project bind <name> <path> --yes` | 当前业务内查找项目、保存全局绑定；显示同名项目在其他业务复用的影响 |
| `install [path] [--dry-run] [--force]` | 解析本机当前业务，补齐缺失仓库，校验并安装产物，无业务选择向导 |
| `update` | 继续转发 install，保持弃用提示 |

示例流程（新命令实施后可用）：

```sh
codew profile use business02 --yes
codew project branch use-registered easygo-backend --remote origin --yes
codew install
```

分支协调命令只针对已存在且不匹配的项目，沿用现有规则（`--remote origin` 为明确 fetch；无需 fetch 时省略）。尚未绑定但有来源的项目由 install 获取。profile use 不要求仓库分支已经匹配，避免无法进入目标业务去协调分支的死循环。业务选择成功不等于安装成功，命令和 doctor 分别报告。

`--branch` 在本地添加时若提供必须与实际分支匹配；远程模式必填，避免隐式远程默认分支改变团队声明。`--repository` 用于本地添加的显式共享来源，`--remote` 选择现有 remote，两者互斥。远程位置参数与这两个来源选项互斥。

本地来源选择：显式 URL > 显式 remote > 唯一 remote；多 remote 未选择时报歧义；零 remote 可以登记但告警。JSON 输入保留旧 location 记录，新增 repository+branch 且无 location 的远程记录；两者都有表示使用本地目录并显式记录来源。纯解析不访问网络，保持 stdin/PTTY/大小限制及输入模式互斥。

### 4. 目录与仓库来源

新模块 `core/project-repositories.js` 负责 URL 解析、来源选择、remote 检查；`core/project-acquisition.js` 负责获取计划/执行/恢复。

默认根目录：`path.join(path.dirname(realWorkspaceRoot), basename(realWorkspaceRoot) + '-projects')`，项目目录使用项目名。工作区路径为文件系统根等不能构造正常同级目录的情况明确失败。沿用项目之间不能嵌套、不能重叠工作区的验证。

clone 目标逐级检查目录/符号链接、路径越界、跨平台保留名字及大小写碰撞；不能只用字符串 startsWith 判断。旧项目名若不适合作为目录段但已有绑定仍可使用；只有尝试默认获取时要求改名或先绑定，不以新目录规则阻止旧工作区读取。

有绑定先使用绑定：绑定失效时报错，不回退 clone。未绑定且默认目录存在（即使空目录）时报冲突，只有本次工具留下且经过恢复校验的获取记录可以续接。`--force` 仅沿用产物覆盖边界，不能覆盖仓库目录、绕过来源和分支错误。

支持常用 HTTPS、SSH URL 与 Git SCP 地址。拒绝本地路径、file URL、Git external-helper 形式和携带密码/Token 的共享 URL；Git 命令使用参数数组、终止选项位置和结构校验，不通过 shell 拼接。凭据通过本机 Git/SSH 管理，日志和错误输出脱敏。网络操作禁用终端/askpass 交互并限制时长；SSH 使用批处理模式，保留用户 SSH host 配置，未知 host key 明确报错。

显式 bind 是用户选择本地副本的动作：展示声明来源和本地 remotes。已绑定目录来源无法确认或不同（例如 fork、SSH alias、无 remote）时告警，继续以显式绑定为准；不自动重写 remote，不宣称 URL 比较能够证明仓库身份。新 clone 则严格使用声明来源和分支。

第一版不递归获取 submodules；发现未初始化 submodule 时报告代码准备未完整。LFS 沿用 Git 的本机过滤器机制；缺失客户端/内容的情形明确提示，本次安装成功仅表示仓库和工作区配置就绪，不表示业务构建/依赖就绪。

### 5. install 拆为获取与产物安装两阶段

1. 在现有工作区写锁内读取声明、业务选择、当前业务源和绑定；检查 CLI 版本、所有引用结构、跨业务身份及已绑定项目的路径/分支。读取当前文件可做的产物冲突预检，避免明显失败后才下载。
2. `planProjectAcquisition` 返回各项目 `reuse / clone / blocked / recover` 及绝对目标路径；无来源无绑定、目录冲突和已有分支不匹配在任何 clone 前聚合报告。
3. `--dry-run` 到此返回项目计划与可静态计算的产物计划，不写本机配置、创建持久目录或访问网络；远程可达性、分支存在性明确标记为待执行验证。不能为获得完整计划调用要求目录已存在的权限/项目检查。
4. 执行 clone，逐项目保存有效绑定。每次落地前核对共享源和本机选择/绑定的预期指纹，不能覆盖外部修改。
5. 重新读取实际绑定与 Git 状态，调用重构后的产物规划。把引用文件和 profile 纳入 stale-plan 检查；原 `applyWorkspaceInstall` 文件事务负责产物/权限/投影/state，不负责回滚仓库。
6. 只有全部校验和产物应用通过，保存新的 appliedProfile、当前业务语义摘要及应用绑定摘要。失败保留上次成功记录，通过与当前期望对比报告未安装。

状态摘要区分：主声明/业务映射摘要、当前业务完整内容摘要、本机当前业务有效绑定摘要；不把非当前业务某个 context 的编辑误报为当前业务产物过期。所有引用结构/同名来源仍须合法，doctor 单独报告非当前业务的问题。

原 `planWorkspaceInstall`/`applyWorkspaceInstall` 是对外导出的 API。保留产物阶段同步合同，不在 plan 中悄悄联网；新增异步获取编排入口由 `installWorkspace` 调用，CLI dry-run 组合两种计划。明确导出与 JSON 结果的兼容字段，追加 `profile`、`projects`、`retainedEffects`、`installationApplied`。

### 6. 外部副作用与重试

同级目录 clone 不放进 `createFileTransaction` 的文件快照。每个项目在同级根下唯一 staging 目录获取，记录 `.codew/acquisitions/` 下的获取意图/进度（workspace UUID、规范根路径、目标、项目名、来源、分支、配置指纹）；验证成功后在同一文件系统内提升到最终目录。提升前重新检查目标未被占用，使用目标锁协调其他 codew 获取，不覆盖任何已有目录。

中断恢复不能仅凭目录名/远程地址认领。校验恢复记录、工具记录的所有权、真实目录、来源、分支和落地阶段；不能确认时保留目录并提示显式 bind。失败仅清理已确认属于本次执行的 staging，绝不删除先前有效项目目录。

install 每个项目完成后保存绑定检查点。A 成功、B 失败时保留 A，返回非零状态和保留效果；重试仅获取 B。获取完成后产物失败，绑定和仓库继续保留，产物文件回滚且不提交成功状态。

远程 `project add` 保持现有批量配置原子性：先完成输入/冲突检查和确认，再获取全部待添加项目；最终使用现有配置+权限事务一次性登记整个批次。获取/事务失败时不留下半批声明，已获取目录与恢复记录保留并明确报告，重复同一输入可以验证后复用，不能假称文件事务撤销了 clone。本地添加不因这个拆分要求其他业务仓库可用。

工作区锁延续 `acquireInitLock` 快速失败；同级获取目录需额外按目标加锁，应固定锁顺序。Git/网络执行可使用异步 spawn，保持心跳和取消处理；超时/取消必须等待子进程退出再释放锁。现有同步 Git 分支操作不必全量重写。

### 7. 文件改动映射与实施顺序

| 阶段 | 文件/模块 | 可独立验证的完成条件 |
| --- | --- | --- |
| A 配置源 | `workspace-manifest.js`、`local-bindings.js`、新增 `project-profiles.js`、`effective-config.js`、`config.js` | v1/v2/旧 YAML 可读；本机业务选择确定；当前有效项目数组稳定 |
| B 编辑与迁移 | `shared-configuration.js`、`project-configuration.js`、`project-bindings.js`、`shared-initializer.js`、分支接受实际配置写入 | 只更新当前源；保留其他业务绑定；迁移全事务且有备份 |
| C CLI | `registry.js`、`cli.js`、新增 `commands/profile.js`、`commands/project.js`、help/completion/renderer/result | 新命令和参数注册正确；确认、JSON 和定向检查语义完整 |
| D 获取 | 新增 `project-repositories.js`、`project-acquisition.js`，复用 `project.js`/`transaction.js` | clone staging、分支校验、鉴权失败、目标冲突、检查点和恢复可测试 |
| E 安装与诊断 | `installer.js`、`commands/install.js`、`doctor.js`、`shared-initializer.js`、`index.js` | init/install/update 统一当前业务；无交互；失败不提交成功状态 |
| F 制品与文档 | `artifacts/templates/agent/`、两种语言 user-guide、README、managed manifest、架构检查脚本 | Agent 只通过 CLI 获取/切业务；说明新增提交文件和外部目录；制品校验匹配 |

doctor 为每个业务报告声明来源和可恢复性，不联网验证远程；无 repository 但已绑定为可用且不可自动恢复的警告，无绑定且有来源提示 install，无绑定无来源提示 bind。显示 desiredProfile/appliedProfile 和分支不匹配，不把“选择成功”报告成“安装成功”。

## Risks / Trade-offs

- 轮流业务复用路径，多个工作区手动绑定同一 worktree 仍可能互相切分支 → 文档明确，分支操作保留现有状态复检；第一版不增加跨所有开发工具的全局 worktree 锁。
- 同级目录可能与别的工作区约定冲突 → 展示目标、检查占用和来源、目标锁；不静默认领/覆盖。
- 共享分支名是移动引用，不能保证成员 commit 一致 → 本期承诺配置/来源/目标分支一致；commit lock 单独设计。
- v2 改变共享配置形状 → 精确 CLI 版本约束、显式迁移、源文件备份、旧格式只读兼容；发布时统一更新版本和制品，不在方案阶段预先填写版本号。
- 同一项目在多份业务文件重复 → 跨业务同名来源校验和明确信息；暂不引入继承系统。
- Git 获取不可通过普通文件事务完全回滚 → 可重试检查点及保留效果，不清理用户仓库来模拟原子性。
- 安装转为网络操作 → 超时、无交互鉴权、先静态检查；全部已绑定时安装不因远程不可达失败。

## Migration Plan

1. **代码先兼容读取，再启用新写入**：保留 v1 内联配置和旧 YAML 逻辑；未迁移的 v1 仍作为虚拟 default 业务运行，不让 install 写共享配置升级。
2. **新 init**：生成 v2 主声明及 `codew-projects/default.yaml`；可用 `init --profile <name>` 指定首个业务名。已有 v2 的 init 保留本机选择，不隐式改团队默认业务。
3. **已有 v1 init**：备份主声明、本机配置和生成基线，将内联数组写入默认业务文件，保留 UUID、仓库信息、分支、上下文、更新策略、路径；更新主声明/local 在同一事务内。
4. **旧 projects.ref init**：按真实引用读取当前文件、备份并迁移为一个业务（默认 default，可显式命名），保留旧文件。其余未引用 YAML 不自动合并；提示可导入候选文件，逐份执行 `profile import business02 --file .codew/config-projects_business02.yaml --yes`。
5. **显式导入**：复制共享字段到安全的新文件，剥离 location。不同业务同名项目的旧路径若不同，已有绑定优先但不默默丢弃差异：导入整体失败并列出冲突，由用户统一目录或使用独立工作区。所有校验在写入前完成。
6. **新增业务维护**：create/from、import 均不改变当前选择和默认业务。第一版删除/重命名业务可由用户编辑共享目录映射和文件；缺失的本机选择必须明确修复，不能自动回退。项目名变化同样视为身份变化，不自动移动代码。
7. **Git 与回退**：只让 `.codew/` 及既有生成物忽略，业务文件可提交；若已有用户宽泛规则将其忽略，诊断提示，不能自动撤销用户规则。迁移失败回滚；需退回旧 CLI 时先用备份/Git 恢复旧共享格式，不自动删除新建项目仓库。
8. **规格衔接**：在归档本变更前先同步前置 `add-shared-workspace-install`，随后同步本变更的覆盖条款。不得把主规格现有的旧引用条款与新共享格式混为同一文件路径约束。

## Validation Plan

新增 `project-profiles.test.js`、`project-acquisition.test.js`；扩展 `shared-workspace.test.js`、配置/CLI/分支/权限/运行失败测试。测试使用临时 Git 仓库和 bare remote，通过隔离 Git 配置的测试 URL 重写或注入执行器验证真实 clone，禁止依赖外网或真实用户凭据。

- 两台机器复制主声明和所有业务文件：默认业务能 clone 安装；选择不同业务不修改共享文件；本机路径独立。
- 同名跨业务分支/context 不同，选择后所有项目与分支命令读取正确；accept-actual/add/remove 只改当前业务文件；其他业务绑定保留。
- 切业务遇到 dirty worktree、分支缺失、部分切换失败：沿用分支命令保护，install 不改 HEAD；修复后安装成功。
- 本地 path、项目文件、批量文件、stdin 添加均保存绑定；init → add → install 不应要求再次 bind。
- 零/单/多 remote、显式来源、远程分支缺失、认证/超时、无 repository、已有/fork 绑定均有精确诊断。
- 默认同级目录、内部嵌套拒绝、大小写冲突、符号链接/路径越界、已有空目录、两个进程竞争目标。
- clone 失败、clone 后未绑定中断、A 成功 B 失败、批量 add 配置/权限回滚、产物事务失败和重试均保留正确副作用。
- dry-run 无持久写和网络；重复 install 不改变仓库 HEAD、声明、绑定和无变化文件时间戳；force 不覆盖仓库。
- 当前引用文件或本机选择并发改变时拒绝旧计划；非当前业务 context 改动不使当前产物错误过期。
- v1、旧自定义 ref、额外业务显式导入、同名路径冲突、迁移失败恢复、共享引用文件能被 Git 跟踪。

实施完成执行 `node scripts/check-cli-architecture.js`、`npm run check`、本变更严格 OpenSpec 校验与 `git diff --check`。本轮只对规划文件校验，不把既有测试结果当作新增能力已通过。

## Open Questions

当前按“轮流开发业务、显式切分支”作为第一版实施基线，无需等待额外选择。自动 worktree、自定义默认获取根目录、commit 锁文件及一键业务切换组合命令后续单独提案，避免在本次实现中隐式扩展。
