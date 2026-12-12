## MODIFIED Requirements

### Requirement: 主配置必须引用独立项目配置

旧工作区没有 codew.json 时，系统 SHALL 要求 `.codew/config.yaml` 的 projects.ref 指向同目录一个安全普通文件，默认 config-projects.yaml。共享 v1 SHALL 支持内联 projects 数组。共享 v2 SHALL 通过 projects.profiles 的 ref 引用 `codew-projects/` 下安全的 YAML 普通文件，以本机选择或团队默认项决定唯一当前业务项目源；不同业务 SHALL NOT 指向同一个可写源文件。系统 SHALL 拒绝越界、绝对引用、符号链接和重复引用。新 init SHALL 生成 v2 共享配置，兼容 YAML SHALL 仅是生成投影。

#### Scenario: 初始化生成拆分配置
- **WHEN** 新工作区初始化成功
- **THEN** 生成 v2 codew.json、默认业务文件以及兼容 `.codew/config.yaml`/config-projects.yaml，业务文件为权威项目源

#### Scenario: 自定义安全引用文件
- **WHEN** 旧工作区的 projects.ref 指向合法 team-projects.yaml
- **THEN** 旧格式项目读取和修改继续使用该实际文件，直到显式迁移

#### Scenario: 内联项目配置被拒绝
- **WHEN** 旧 YAML 的 projects 为内联数组或缺少 ref
- **THEN** 返回稳定引用诊断；该限制不误用于共享 v1 的合法内联项目数组

#### Scenario: 引用文件无效
- **WHEN** 旧 ref 或共享 v2 的当前业务引用缺失、越界、非普通文件或重复指向可写业务源
- **THEN** 报错包含主声明、业务、引用路径和修复说明，不猜测其他源

### Requirement: 项目配置文件必须使用独立版本和现有项目记录

项目 YAML SHALL 是 schemaVersion 1 和 projects 数组。旧项目源 SHALL 保留 name/location/branch/type/context 等既有字段。共享业务文件 SHALL 保留 name/branch/type/context、可选 repository/allowUpdateLatest 并禁止 location；本机路径 SHALL 来自 local.json。兼容投影 SHALL 输出现有逻辑字段，对未绑定项目明确表达 null，不将投影当成权威源。

#### Scenario: 合法项目配置被解析
- **WHEN** 引用文件版本和项目数组合法
- **THEN** 有效配置向现有项目命令暴露合并本机绑定后的 config.projects 数组

#### Scenario: 项目配置格式错误
- **WHEN** 引用文件无法解析、版本不支持、projects 不是数组或共享业务文件含 location
- **THEN** 项目配置域无效并给出文件和业务归属的稳定诊断

### Requirement: 现有项目 CLI 语义保持不变

现有本地项目添加、删除、查询、校验、权限和分支命令 SHALL 保留原参数、确认规则、基本结果字段及定向验证语义。旧格式读写实际 projects.ref；共享 v1 修改内联声明和绑定；共享 v2 只读写当前业务源并维护本机绑定及兼容投影。新增远程输入 SHALL 遵循仓库获取规格，不能破坏本地输入的事务保证。stdin、项目文件和批量文件入口 SHALL 保留输入互斥、大小限制、无交互确认及解析诊断。

#### Scenario: 项目新增只更新项目文件
- **WHEN** 已确认添加无冲突本地项目
- **THEN** 写入该格式的权威项目源，共享 v2 的其他业务文件不变，执行绑定及权限后置验证

#### Scenario: 从 stdin 批量新增项目
- **WHEN** project add --stdin --yes --json 收到合法批量输入
- **THEN** 按输入类型完成验证/获取后一次提交该批项目配置与权限，保留事务及回滚合同

#### Scenario: stdin 输入模式互斥
- **WHEN** stdin 与位置参数、project-file 或 projects-file 同用
- **THEN** 读取 stdin 或写入前返回 PROJECT_INPUT_MODE_CONFLICT

#### Scenario: stdin 非交互确认
- **WHEN** 使用 stdin 而没有 --yes
- **THEN** 消费 stdin 前返回 CLI_CONFIRMATION_REQUIRED

#### Scenario: 空或超限 stdin
- **WHEN** stdin 为空或超出既有大小限制
- **THEN** 返回 PROJECT_INPUT_EMPTY 或 PROJECT_INPUT_TOO_LARGE 且无写入

#### Scenario: 非法 stdin JSON
- **WHEN** stdin 无法解析或不是合法非空项目批次
- **THEN** 返回稳定项目输入诊断且无写入

#### Scenario: 项目删除仍然删除记录
- **WHEN** 执行已确认的 project remove
- **THEN** 从当前权威源删除记录并执行当前业务权限撤销，保留其他业务所需绑定及所有 Git 目录

#### Scenario: 分支更新写入项目文件
- **WHEN** project branch accept-actual 更新注册分支成功
- **THEN** 仅更新当前权威源的目标记录和兼容投影，保留过期计划检查和后置验证

### Requirement: 跨文件写入必须具备事务和验证

项目配置变更 SHALL 快照并恢复所有会修改的权威源、本机绑定、兼容投影、state 和权限文件。系统 SHALL 验证持久化逻辑项目数组和业务归属后提交。外部 Git 获取 SHALL 独立报告可保留副作用，不能假称文件事务回滚了 clone。其他业务绑定 SHALL 不因保存当前业务数组而丢失。

#### Scenario: 项目文件写入失败时回滚
- **WHEN** 配置或权限阶段修改后失败
- **THEN** 恢复实际源和所有相关文件，返回稳定失败；已获取仓库单独报告并保留

#### Scenario: 并发修改被拒绝
- **WHEN** 计划后引用文件、本机业务选择或相关绑定被改变
- **THEN** 返回 stale-plan/conflict，不覆盖新配置

### Requirement: 文档必须说明唯一的拆分格式

README SHALL 区分新共享 v2、共享 v1 兼容和旧 YAML 迁移；说明当前业务唯一权威源、需要提交主声明及所有业务引用文件、本机选择和路径不提交、投影不能替代共享源。文档 SHALL 说明同级目录获取和业务选择不自动切换已有 Git 分支。

#### Scenario: 用户可按文档创建配置
- **WHEN** 用户阅读项目配置文档
- **THEN** 能找到默认/多业务结构、引用限制、绑定与远程添加、业务切换步骤及旧 projects.ref 显式导入示例
