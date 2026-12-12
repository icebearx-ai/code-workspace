## Why

现有 state.json 只记录本机安装状态，无法在团队 clone 后恢复配置。需要将团队声明与本机路径分离，并区分配置编辑与配置安装。

## What Changes

- 新增可提交的 codew.json、本机 local.json 和确定性的 install 流程。
- **BREAKING** 新版工作区的配置源改为共享声明；本地 YAML 仅为派生产物。
- init 创建、迁移、调整声明并安装；update 弃用并转发 install，修改配置的选项迁至 init。
- 项目添加、删除、接受分支写共享声明；新增 project bind 绑定已有项目。
- 全部 Agent 产物纳入计划、冲突检查、事务和状态记录，增加安装差异诊断与忽略规则。

## Capabilities

### New Capabilities
- `shared-workspace-install`: 共享配置、本机绑定、初始化迁移、可重复安装及一致性检查。

### Modified Capabilities
- `project-config-reference`: 新版共享工作区将原有分离 YAML 作为兼容投影，旧格式保持可迁移。

## Impact

涉及 core 配置、初始化、托管文件、锁、doctor、CLI 路由、项目与分支写入、文档和内置模板。复用现有依赖，不增加网络安装或仓库 clone 能力。
