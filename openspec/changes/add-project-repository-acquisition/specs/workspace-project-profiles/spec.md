## ADDED Requirements

### Requirement: 共享业务配置集
系统 SHALL 支持 schemaVersion 2 的 codew.json，通过 projects.defaultProfile 和 projects.profiles 中的 ref 登记多个完整业务项目文件。项目文件 SHALL 保存 schemaVersion 1 和无 location 的项目记录；主声明及所有被引用文件 SHALL 作为团队共享源。系统 SHALL 保留 schemaVersion 1 内联 projects 的读取并将其视为虚拟 default 业务。

#### Scenario: 两份业务引用同一个项目
- **WHEN** business01 与 business02 包含同名同来源项目但分支和上下文不同
- **THEN** 各业务独立保留字段值，不隐式合并，能够分别解析为有效项目列表

#### Scenario: 跨业务同名仓库冲突
- **WHEN** 两个业务为同名项目声明无法归一为同一来源的不同 repository
- **THEN** 配置校验失败并定位到业务和文件，不复用一个绑定访问两个不同仓库

### Requirement: 本机业务选择与安装状态分离
本机配置 SHALL 支持可选 activeProfile 和全局项目路径绑定。选择优先级 SHALL 为本机 activeProfile、团队 defaultProfile。显式本机选择不存在时 SHALL 报错；系统 SHALL NOT 自动回退。选择业务 SHALL NOT 切换分支、获取仓库、修改共享默认项或声称安装成功。

#### Scenario: 不同成员选择不同业务
- **WHEN** 两个成员分别执行 profile use business01/business02 --yes
- **THEN** 仅各自 local.json 改变，共享声明和引用文件内容不变

#### Scenario: 团队删除本机正在选择的业务
- **WHEN** 本机 activeProfile 不再出现在共享目录映射中
- **THEN** install 报业务不存在，提示重新选择，不自动使用其他业务

#### Scenario: 选择后尚未安装
- **WHEN** 选择业务与上次成功安装业务不同
- **THEN** profile list 和 doctor 区分 desiredProfile 与 appliedProfile，并报告需要安装

### Requirement: 业务创建与旧文件导入
系统 SHALL 提供 profile list/show/use/create/import。create SHALL 创建空业务或显式复制指定业务的共享声明。import SHALL 显式读取指定旧项目 YAML 或新业务 YAML，剥离 location 并合入本机绑定。新增引用文件、主声明和本机绑定 SHALL 作为一次文件事务提交，且 SHALL NOT 隐式切换当前业务或覆盖重名业务。

#### Scenario: 从业务一创建业务二
- **WHEN** 执行 profile create business02 --from business01 --yes
- **THEN** 创建独立共享文件和目录条目，保留当前业务选择和原文件，不复制本机路径进入共享源

#### Scenario: 导入路径冲突
- **WHEN** 被导入业务的同名项目路径与已有绑定不同
- **THEN** 导入失败且不写入半成品声明，列出冲突供用户解决

### Requirement: 所有项目入口使用当前业务
有效配置解析 SHALL 为 install、项目命令、分支命令、权限命令和 Agent 提供相同的当前业务项目数组。add/remove/accept-actual/repository set SHALL 仅修改当前业务的权威项目源。定向项目命令 SHALL NOT 因其他业务的仓库未绑定而失败。

#### Scenario: 接受当前分支
- **WHEN** 当前业务为 business02 并执行 project branch accept-actual backend --yes
- **THEN** 只修改 business02 中 backend 的 branch，不修改 business01 或默认业务指针

#### Scenario: 从当前业务移除跨业务共享项目
- **WHEN** 从 business02 删除 backend 而 business01 仍引用 backend
- **THEN** 保留全局绑定和本地 Git 目录，且只改变 business02 项目声明

#### Scenario: 定向添加本地项目
- **WHEN** 当前业务添加有效本地项目，而其他业务存在尚未获取的仓库
- **THEN** 允许完成定向添加与权限验证，不尝试克隆或验证其他业务仓库

### Requirement: 分支协调与安装边界
系统 SHALL 将业务中的 branch 视为期望分支。install SHALL 在首次克隆时检出该分支，但 SHALL NOT 切换、pull、reset 已有仓库。已有仓库不匹配时 SHALL 使用现有分支诊断并引导明确的分支协调。第一版 SHALL 以轮流业务复用同一项目目录为合同，不提供自动 worktree 管理。

#### Scenario: 切换业务后已有分支不匹配
- **WHEN** business02 要求分支 b 而绑定目录在分支 a
- **THEN** profile use 可以成功，install 校验失败且不修改分支、HEAD 或未提交文件

#### Scenario: 显式协调后恢复安装
- **WHEN** 用户通过既有 use-registered 命令完成分支切换后重试 install
- **THEN** 按 business02 安装并仅在成功后更新 appliedProfile

### Requirement: 多源摘要与并发保护
安装与项目写操作 SHALL 校验主声明、当前业务源、本机选择和相关绑定的计划指纹。成功状态 SHALL 记录当前业务内容和有效绑定摘要。非当前业务 context 编辑 SHALL NOT 单独使当前业务产物过期；跨业务来源冲突仍 SHALL 报告。

#### Scenario: 业务文件在计划后改变
- **WHEN** 产物应用前当前业务文件或本机选择已被外部修改
- **THEN** 拒绝旧计划，不覆盖新输入，不提交新的安装成功状态

### Requirement: 显式迁移与完整性诊断
init SHALL 支持将 v1 内联或旧 projects.ref 当前引用迁移为 v2，并备份原文件、保留身份及本机绑定。install SHALL NOT 迁移共享源。旧格式其他业务文件 SHALL 通过显式 import 逐个迁移，不自动猜测并合并任意 YAML。

#### Scenario: 自定义旧引用迁移
- **WHEN** 旧工作区引用 config-projects_business01.yaml 并运行 init
- **THEN** 迁移该实际引用为一个业务并保留原件，提示其他业务可显式导入，不宣称迁移了未读取文件

#### Scenario: 当前有效但不能自动恢复的项目
- **WHEN** 某项目已有有效本机绑定但没有 repository
- **THEN** 本机安装可继续，doctor 报告该项目缺少可自动获取来源，不谎称已验证远程可达性
