## ADDED Requirements

### Requirement: 本地与远程项目输入
project add SHALL 接受本地 Git 路径或远程仓库地址，并保留项目文件、批量文件和 stdin 入口。远程输入 SHALL 指定 branch；本地输入 SHALL 采用实际分支，显式 branch 不匹配时失败。本地来源 SHALL 按显式 repository、显式 remote、唯一 remote 的规则解析；多 remote 无选择时报歧义，零 remote 可以登记并警告。项目登记 SHALL 自动保存本机绑定。

#### Scenario: 本地添加后直接安装
- **WHEN** 用户执行 init、本地 project add、install
- **THEN** 项目声明无 location，本机绑定已存在，install 不要求重复 bind

#### Scenario: 远程添加
- **WHEN** 用户提供远程地址、分支、项目元数据并确认添加
- **THEN** 获取并验证仓库，在当前业务登记共享声明并保存本机路径和必要权限

#### Scenario: 无 remote 的本地项目
- **WHEN** 本地 Git 仓库没有 remote
- **THEN** 可以登记并使用，报告其他成员需要显式绑定，不能伪造远程来源

#### Scenario: 多 remote 未选择
- **WHEN** 本地仓库有多个 remotes 且输入未指定 repository 或 remote
- **THEN** 添加在写入前失败并列出可选择名称，不默认把 fork 当成团队来源

### Requirement: 补充项目来源
系统 SHALL 提供 project repository set，只修改当前业务共享来源并验证跨业务同名来源一致性。该命令 SHALL NOT 修改本机 remote、克隆或更换本机绑定。

#### Scenario: 为本地项目补充来源
- **WHEN** 用户为此前无 repository 的项目显式设置远程地址
- **THEN** 当前共享文件记录来源，原目录和 Git 配置保持不变，其他机器可据此获取

### Requirement: 同级获取目录与绑定优先
未绑定项目 SHALL 默认获取到工作区真实路径同级的 `<工作区目录名>-projects/<项目名>`。有效显式绑定 SHALL 优先于默认目标；无效绑定 SHALL 报错而非自动换目录。路径校验 SHALL 保留与工作区及项目之间不重叠的规则，并检查越界、符号链接、跨平台非法目录段和名称碰撞。

#### Scenario: 保留已有个人目录
- **WHEN** 用户先 bind 到自己的有效目录再 install
- **THEN** 使用该目录，不在默认目标重复 clone，不修改其 remote

#### Scenario: 已有目标不能认领
- **WHEN** 未绑定项目的默认目标已存在且无可验证的工具恢复记录
- **THEN** 报冲突并提示 bind 或移走冲突目录，force 也不覆盖

#### Scenario: 已绑定但目录丢失
- **WHEN** local.json 的绑定指向不存在目录
- **THEN** install 要求修复绑定，不回退到默认目标获取另一副本

### Requirement: 无交互的按业务安装
install SHALL 只获取当前业务缺失且有 repository 的项目，并在网络操作前聚合已知阻塞条件。已绑定来源无法确认或与声明不同 SHALL 告警并保留显式绑定的优先权。版本、声明、现有分支或路径校验失败 SHALL NOT 被 force 绕过。全部项目已绑定时 SHALL 不要求网络可用。

#### Scenario: clone 工作区后的第一次安装
- **WHEN** 工作区只有合法声明及引用文件，当前业务项目都有可访问来源和目标分支
- **THEN** install 获取项目、保存绑定并安装产物，不询问工具、语言或业务

#### Scenario: 缺少来源与绑定
- **WHEN** 当前业务任一项目同时缺 repository 和绑定
- **THEN** 在开始 clone 前列出缺失项目及 bind 修复方式，不能静默跳过后报告完整成功

#### Scenario: 再次安装不更新代码
- **WHEN** 当前业务所有绑定有效且分支匹配
- **THEN** 重复 install 不 fetch/pull、不切分支，不改变仓库 HEAD 和未提交内容

### Requirement: 仓库获取与产物事务分离
仓库获取 SHALL 使用 staging、验证和目标占用保护。install SHALL 逐项目持久化成功绑定并提供可验证的中断恢复记录。产物安装 SHALL 保留既有事务回滚；只有所有项目和产物验证成功才提交安装成功状态。

#### Scenario: 部分获取失败
- **WHEN** A 获取并绑定成功而 B 失败
- **THEN** 返回非零状态、列出保留的 A 和失败的 B，不更新成功安装状态，重试可复用 A

#### Scenario: clone 完成后进程中断
- **WHEN** 最终目录已生成但绑定检查点尚未提交
- **THEN** 重试只在恢复记录、目录、来源和分支验证通过后续接；无法确认则保留目录并要求显式 bind

#### Scenario: 产物安装失败
- **WHEN** 所有仓库获取完成但配置产物写入或验证失败
- **THEN** 回滚产物事务，保留有效仓库及绑定，返回 installationApplied false 和保留效果

### Requirement: 批量添加的配置原子性
批量 project add SHALL 在全部输入检查、确认和获取完成后一次性提交当前业务声明、绑定、投影及权限。获取或提交失败 SHALL 不留下半批声明；已获取目录 SHALL 明确报告为保留效果并可验证复用。

#### Scenario: 批次第二个远程失败
- **WHEN** 添加 A/B 的批次中 A 获取成功而 B 失败
- **THEN** A/B 都不部分登记，A 的已获取目录和恢复记录保留，重试相同批次可以校验复用 A

### Requirement: 预演与结果诊断
install --dry-run SHALL 不创建持久文件或目录、不修改声明或绑定、不访问网络，返回当前业务、项目动作和目标绝对路径，以及可静态计算的产物计划。尚不能验证的远程状态 SHALL 标为待执行校验。CLI JSON SHALL 保留现有结果字段并增加获取/业务/保留效果信息。

#### Scenario: 无绑定的预演
- **WHEN** 仅有声明的工作区执行 install --dry-run
- **THEN** 输出 clone 计划，不因为目标目录尚不存在就调用 Git/权限实体验证而失败，也不声称远程分支已经存在

### Requirement: 远程访问和目录所有权
共享 repository SHALL 是受支持且无密码/Token 的远程引用。获取 SHALL 使用参数数组执行 Git、禁止认证交互、具有超时/取消处理且不记录凭据。系统 SHALL 使用工作区与获取目标锁防止 codew 并发覆盖，清理仅限明确拥有的临时目录。

#### Scenario: 私有仓库认证失败
- **WHEN** Git 无法在无交互条件下访问仓库
- **THEN** 返回项目归属的失败和本机凭据修复说明，不挂起等待终端输入，不在共享源写入凭据

#### Scenario: 获取目标被占用
- **WHEN** 另一个进程在计划后占用最终目标
- **THEN** 获取失败或等待明确锁结果，不覆盖已存在目录，释放锁前终止自己的 Git 子进程

#### Scenario: 首次克隆含 submodule
- **WHEN** 获取的项目声明 submodules
- **THEN** 默认不递归获取，报告未初始化内容和准备边界，不自动执行依赖安装脚本
