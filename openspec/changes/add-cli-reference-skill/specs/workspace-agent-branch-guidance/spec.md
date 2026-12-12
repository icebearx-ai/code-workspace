## MODIFIED Requirements

### Requirement: 未注册项目必须通过 add-projects 恢复
当目标项目不在当前业务配置时，Agent SHALL 暂停该项目的开发，按相关业务线索通过 profile 元数据确认是否选错业务。确实未登记时 SHALL 请求本地路径或远程来源，并在用户授权添加后使用 `codew-add-projects`。Agent SHALL NOT 猜测路径、使用 project show 搜索或擅自添加其他业务已有项目。

#### Scenario: 用户使用显式路径注册
- **WHEN** 用户明确要求添加项目并提供路径
- **THEN** Agent 可直接进入添加技能，不要求用户再次输入技能名称；写入前审阅计划并复用已有充分授权

#### Scenario: 用户提供远程仓库
- **WHEN** 用户要求添加远程仓库
- **THEN** Agent 收集明确分支及必要元数据，区分用户提供的上下文和已验证代码事实，不编造仓库内容

#### Scenario: 用户无法提供来源
- **WHEN** 确认项目未登记且用户无法提供本地路径或远程来源
- **THEN** Agent 暂停该项目开发，不猜测路径继续

## ADDED Requirements

### Requirement: 命令选择和业务状态一致
静态入口及参考技能 SHALL 区分 init、install、bind、profile use 和 update-latest。业务切换 SHALL 区分 selected 与 installed 状态，刷新旧项目事实，并说明安装不切分支。普通项目任务 SHALL NOT 扩展到全业务安装或无关仓库检查。

#### Scenario: 切换业务并准备工作区
- **WHEN** 用户要求切换业务并完成准备
- **THEN** Agent 选择业务、协调相关现有分支、通过 install 获取缺失项目和应用配置，再按工作入口准备目标项目

### Requirement: 分支选项说明配置影响
分支技能 SHALL 在选择处说明使用注册分支仅切换本地工作树，接受实际分支会改变当前业务的共享期望分支；必要选择可以复用用户已明确授权的方向，但 SHALL NOT 自动选择接受当前分支以掩盖业务不匹配。

#### Scenario: 接受当前分支
- **WHEN** 用户考虑接受实际分支
- **THEN** 用户能在选择处了解共享业务配置会被修改，不将其误认为本地偏好
