# Code Workspace 架构

Code Workspace 是一个轻量本地控制平面，不是生产项目，也不是插件运行时。

长期设计决策、被否决方案和不可回退的产品边界记录在 [`docs/design-decisions.zh-CN.md`](docs/design-decisions.zh-CN.md)。修改 Agent 集成、项目作用域、CLI 合同或 Hook 生命周期时，必须同步检查该决策记录。

```text
┌────────────────────────────────────────────┐
│ Built-in Agent Integration                 │
│ SessionStart Hook / Skills / 权限适配     │
└──────────────────────────┬─────────────────┘
                           │
┌──────────────────────────▼─────────────────┐
│ Workspace Project Domain                   │
│ 项目注册表 / 分支期望状态 / 校验          │
└──────────────────────────┬─────────────────┘
                           │
┌──────────────────────────▼─────────────────┐
│ Foundation                                 │
│ CLI / 配置 / 事务 / 诊断 / 国际化         │
└────────────────────────────────────────────┘
```

## Foundation

Foundation 提供：

- CLI registry、parser、统一结果和错误 envelope；
- `codew.json` 团队声明、`local.json` 本机绑定与兼容 YAML 投影；
- init 编辑/迁移声明，install 按精确版本无向导应用声明；
- 工作区写锁、配置读取、迁移和原子持久化；
- 计划、确认、事务、回滚和后置验证；
- 托管资产摘要和完整性检查；
- 中英文支持。

Foundation 不理解项目归属、Git 分支权威或 Agent 配置格式。

## Workspace Project Domain

Workspace Project Domain 负责：

- Workspace 身份；
- 项目注册、删除、列表和查询；
- 显式项目作用域；
- 注册分支与实际分支的检查和协调；
- `allowUpdateLatest` 受限 fast-forward；
- 项目与 Workspace Doctor。

安全边界：

- 不根据对话猜测项目、路径、归属或分支；
- 不编辑项目生产代码；
- 不执行 stash、reset、rebase、非 fast-forward merge 或冲突处理；
- 不读取或写入项目 `openspec/`。

## Built-in Agent Integration

Agent 集成是 CLI 发布物的一部分，不是可插拔扩展：

- Claude / Codex SessionStart Hook；
- 静态 SessionStart 使用说明入口 `codew hook session-start`；
- `codew-add-projects`；
- `codew-resolve-branch`；
- Claude / Codex 权限适配器。

User Guide、Skill 和 Command 由 `artifacts/manifest.json` 声明来源、摘要、目标、工具适用性和托管语义。Agent Hook 由 `src/core/agent-hooks.js` 负责计划、合并、验证和取消选择后的移除。SessionStart 只调用静态 `codew hook session-start` 子命令注入使用说明，不扫描项目、不报告项目状态。CLI 不生成 `AGENTS.md` 或 `CLAUDE.md`。

公开工具目录由 `src/core/command-adapters/index.js` 中实际注册的 Adapter 反向生成。当前受支持工具为 `claude`、`codex`、`cursor`、`windsurf`、`gemini` 和 `deepseek`；新增工具必须先实现 Adapter，才能进入 CLI 参数校验和初始化选择。

## 非目标

- 不安装、升级或卸载扩展；
- 不提供 Registry、Extension Store 或扩展运行时；
- 不监控 AI Session；
- 不管理会话生命周期；
- 不读写 `openspec/`；
- 不代替用户处理 Git 冲突或生产代码。

## 设计决策记录

[`docs/design-decisions.zh-CN.md`](docs/design-decisions.zh-CN.md) 是跨版本的设计决策账本，记录：

- 为什么产品只负责项目发现、定向校验和分支对齐；
- 为什么 SessionStart 只提供静态使用说明；
- 为什么 `context` 被删除，`project show` / `project verify` 必须定向；
- 为什么权限默认按项目执行，全量授权必须显式使用 `--all`；
- 为什么 Agent 工具目录由 Adapter 反向生成；
- 为什么 Agent 注册项目使用临时文件而不是 PTY stdin；
- 哪些 Skill 和 CLI 方案已经被明确否决。

后续变更如果推翻既有决策，必须新增 ADR 并标记取代关系，不得只在实现和 CHANGELOG 中静默改变行为。

## 旧扩展状态

`.codew/ext-manifest.json` 只作为历史迁移输入。可验证的旧普通扩展文件和扩展 Hook 可在确认后清理；未知内容保留并由 Doctor 报告。旧版托管的 `AGENTS.md`、`CLAUDE.md` 和旧内联 Claude Plugin Hook 也会在指纹可验证时迁移清理。
