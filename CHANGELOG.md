# Changelog

Code Workspace 的所有重要变更都记录在此文件中。

格式基于 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，版本遵循 [Semantic Versioning](https://semver.org/spec/v2.0.0.html)。

## [Unreleased]

### 新增与变更

- 新增 `profile apply <name>`：按目标 profile 自动推导项目集合，完整预检后复用现有安全分支切换规则协调分支、验证、写入本机选择并执行 install；支持 `--dry-run`、`--allow-remote`、`--remote` 和 JSON 结果。`profile use` 继续保持只选择、不切换 Git 分支的语义。
- 新增可提交的 `codew.json` 和本机 `.codew/local.json`，旧 YAML 改为兼容投影；init 提供旧工作区备份迁移。
- 新增无配置向导的 `codew install`，支持首次安装、同步、修复、dry-run、版本约束与失败回滚；update 弃用，配置编辑归 init。
- 新增 `project bind`；项目添加/删除/接受分支同步共享配置，保持定向作用域。
- 所有 Agent Skills 纳入统一计划和状态基线；doctor 增加声明与绑定差异、派生配置修改诊断。
- 生成物使用精确 Git 忽略规则，保留已有用户混合 Agent 配置。

### 修复

- SessionStart 指引要求 Agent 在项目校验或分支协调后统一执行 `project branch update-latest`，由命令读取 `allowUpdateLatest` 并作为项目工作前的最终门。
- 项目更新策略字段改为 `allowUpdateLatest`，默认启用，并在 `project add` 注册项目时显式写入。
- 初始化改为通过 Claude Code / Codex 的 `SessionStart` Hook 注入静态使用说明，不再生成 `AGENTS.md` 或 `CLAUDE.md`；`AGENTS.md` 归用户所有。
- Claude Code 使用 `hookSpecificOutput`，Codex 使用顶层 `additionalContext`，修正不同 Agent 的 Hook 输出协议。
- `update` 会安装、修复和验证 Agent Hook，并保留配置文件中不属于 Workspace 的其他 Hook 条目。
- `doctor` 会报告 Hook 缺失、过期或配置无效。
- 迁移可验证的旧托管 `AGENTS.md`、`CLAUDE.md` 和旧版内联 Claude Plugin Hook。
- 将 Agent 工具目录收敛为已实现 Adapter 的 6 个工具；移除仅声明名称但没有 Hook、Skill 或权限实现的 25 个工具。
- `--tools all` 只选择真实支持的 Adapter；旧 Workspace state 中的无 Adapter 工具会被 `doctor` 报告，并由 `update` 自动清理。
- `codew-add-projects` 改为通过 Agent 原生文件写入生成临时 JSON，再使用 `project add --projects-file` 注册，避免 PTY 行缓冲截断 stdin。
- `project add --stdin` 在 stdin 为 TTY 时立即返回 `PROJECT_STDIN_TTY_UNSUPPORTED`，并提示改用 `--projects-file`；管道自动化仍可继续使用 stdin。
- 移除动态 `context` 命令；SessionStart 只调用静态 hook 子命令，不扫描项目或注入项目状态。
- `project verify` 必须指定一个或多个项目；全 Workspace 诊断统一由显式 `doctor` 承担。
- `permissions apply` 改为按项目授权；全量授权必须显式使用 `--all`，无范围或范围冲突会在写入前失败。
- `project add` 只运行时校验新增项目，已有无关项目的分支或运行时问题不再阻断注册。
- `project show` 改为必须提供项目名，并明确它不是搜索命令；未注册项目错误会提示询问绝对路径并使用 `codew-add-projects`。
- SessionStart Hook 改为调用全局 `codew hook session-start --format <format>`，不再向 Workspace `scripts/` 安装或管理 Hook 脚本。
- 移除 `init` 的开发模式交互、`--dev` 参数、`workspace.dev` 新写入和依赖安装阶段；旧配置中的 `workspace.dev` 会被兼容忽略，并在配置重写时移除。
- 新增 `docs/design-decisions.zh-CN.md`，沉淀渐进式项目处理、Agent 分层、Hook 生命周期、CLI 合同和已否决方案，供后续变更检查以避免设计漂移。

## [2.0.0] - 2026-10-21

### 移除

- **BREAKING** 移除扩展安装、升级、卸载、搜索、info、打包、scaffold、digest 和运行命令。
- **BREAKING** 移除用户级扩展 Registry 配置与 `config` 命令。
- **BREAKING** 移除 Nexus Registry、本地 Extension Store、扩展 manifest 协议和扩展运行时。
- 移除 monitor 扩展、Provider Hook 适配和扩展拥有的 `.codex/hooks.json` 组合能力。

### 变更

- `codew-workspace-guard` 改为内置托管 Agent 集成，继续生成 Workspace 指令、添加项目 Skill/Command 和分支恢复 Skill。
- `init`/`update`/`doctor` 直接管理内置 Agent 资产，不再执行扩展入口。
- 可识别的旧扩展状态与 Hook 通过确认后的安全清理计划移除；未知修改保留并报告。
- 项目注册、描述、授权、分支检查与安全恢复能力保持不变。
- 依赖和 npm 发布内容显著缩减，项目版本提升为 `2.0.0`。

## [1.1.0] - 2026-09-24

### 新增

- 新增本地扩展安装：`codew extension install --local <tarball>`。开发者可以在发布到 Registry 前，将最终生成的 `.tgz` 包安装到 Workspace 中进行验证。该流程复用 tarball 完整性校验、安全解压、Extension Store 导入、确认、事务、回滚及生命周期处理；本地包以 `source: local` 记录，相同包可幂等复用，不同 digest 的同版本包会被拒绝。([ea2323a](https://github.com/icebearx-ai/code-workspace/commit/ea2323a2cc8b04f79e22caa9e1770f6e93a49a3a))
- 新增 `codew init` 开发模式选择。交互式初始化会询问开发模式；新 Workspace 默认选择“是”，已有 Workspace 使用已保存的值作为默认选项。也可以通过 `--dev true` 或 `--dev false` 在非交互模式下直接指定。([981df89](https://github.com/icebearx-ai/code-workspace/commit/981df89932edb7bc1b211e80fafab6588ef2fca9))

[Unreleased]: https://github.com/icebearx-ai/code-workspace/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/icebearx-ai/code-workspace/compare/v1.0.0...v1.1.0
