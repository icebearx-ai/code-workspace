## Why

共享配置、远程仓库和业务配置已实现，但模型的命令知识分散在会话入口和专用技能中，添加项目的显式触发限制也与入口引导冲突。需要一份按需加载、与真实 CLI 一致的参考，使模型能根据任务选择操作，并清楚区分本地和团队影响。

## What Changes

- 新增 `code-workspace-cli` 技能，提供简短入口、命令参考和故障处理参考，随选中的工具完整安装和更新。
- 优化静态会话入口、添加项目和分支技能：自然语言添加意图、已有授权复用、业务选择与安装状态、共享分支变更影响、远程上下文来源。
- 更新未找到项目的修复提示，支持远程来源和业务配置排查。
- 扩展技能文件分发及生命周期检查，复用真实 CLI 解析器校验文档命令。

## Capabilities

### New Capabilities
- `workspace-cli-reference`: 按需 CLI 参考技能及完整资源分发。

### Modified Capabilities
- `workspace-agent-branch-guidance`: 统一命令选择、业务切换和未注册项目恢复指引。

## Impact

涉及 artifacts、SessionStart 指引、项目错误提示、托管技能分发、测试及 README。无新增依赖，不改变 Git 操作和共享配置格式，不增加自动生成远程项目上下文的 CLI 能力。
