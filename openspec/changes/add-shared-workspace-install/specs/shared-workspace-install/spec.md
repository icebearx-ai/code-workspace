## ADDED Requirements

### Requirement: 团队声明与本机绑定分离
系统 SHALL 使用 codew.json 保存完整团队配置、精确 CLI 版本，并仅在 local.json 保存项目绝对路径；共享 UUID SHALL 在 clone 后保持不变。

#### Scenario: 两台机器恢复同一声明
- **WHEN** 两个成员分别绑定同名项目的不同目录并执行 install
- **THEN** 团队配置保持相同，本地产物中的路径分别匹配各自绑定，codew.json 不变

### Requirement: 配置编辑与安装分离
init SHALL 创建、迁移或调整共享声明并尝试安装；install SHALL 无向导地应用已有声明，缺少声明、版本不符或路径未绑定时给出明确错误。

#### Scenario: 拉取语言修改
- **WHEN** 成员拉取 language 从 zh-CN 变为 en-US 的配置并执行 install
- **THEN** 生成英文产物，不询问语言或工具，不修改共享声明

#### Scenario: 配置已保存但安装失败
- **WHEN** init 保存声明后遇到文件冲突
- **THEN** 返回失败并分别报告配置已保存、安装未成功，允许 install 重试

### Requirement: 安装可重复且可验证
系统 SHALL 对完整产物计划执行冲突检查、事务回滚和最终验证，仅成功时记录摘要；重复安装 SHALL 不制造内容变化。所有工具 Skills SHALL 采用同一管理机制。

#### Scenario: 文件冲突与缺失
- **WHEN** 产物缺失或发生未知修改
- **THEN** install 补齐缺失文件，对未知修改报冲突，force 不得绕过声明或版本错误

#### Scenario: 阶段失败
- **WHEN** 应用本地产物阶段失败
- **THEN** 回滚已写文件且不提交新的成功状态

### Requirement: 项目编辑与绑定闭环
项目添加、删除、接受当前分支 SHALL 更新共享声明；project bind SHALL 仅修改本机绑定并可在首次 install 前执行。定向操作 SHALL 不被其他未绑定项目阻塞。

#### Scenario: 首次绑定
- **WHEN** 只有共享声明的工作区执行 project bind
- **THEN** 记录有效 Git 目录且不要求已有安装状态，不修改期望分支

### Requirement: 诊断与兼容迁移
doctor SHALL 识别未安装、声明变化、绑定缺失和生成物偏离；init SHALL 保留旧身份、项目、分支和路径完成迁移。update SHALL 弃用并仅在无配置编辑选项时转发 install。

#### Scenario: 旧工作区迁移
- **WHEN** init 发现旧 YAML 而无共享声明
- **THEN** 从实际 projects.ref 读取并备份旧配置，拆分团队字段和本机路径
