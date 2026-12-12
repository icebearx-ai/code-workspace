## 1. 配置版本与业务解析

- [x] 1.1 扩展 workspace-manifest.js：接受 v1/v2，验证默认业务、业务名、安全引用、独立文件和跨业务同名仓库来源；添加非法引用及 v1 兼容用例。
- [x] 1.2 扩展 local-bindings.js：兼容 v1，支持 v2 activeProfile；本机写入保留其他业务绑定；添加未知业务选择及版本升级测试。
- [x] 1.3 新建 project-profiles.js，实现目录读取、当前业务解析、v1 虚拟 default、权威源定位和指纹，保持声明校验与仓库可用性校验分离。
- [x] 1.4 重构 effective-config.js 和 config.js 按域加载，新增权威源定位接口，保留兼容投影路径接口；验证 language/identity 和定向项目操作不依赖所有仓库齐备。

## 2. 定向配置写入与业务命令

- [x] 2.1 改造 shared-configuration.js 和 configurationWriteTargets，当前业务写入不重建全局绑定；以测试覆盖删除跨业务项目仍保留绑定。
- [x] 2.2 改造 project-configuration.js、project-bindings.js 和 accept-actual 的写入路径、快照和 stale-plan 验证，事务覆盖实际业务文件、local、投影、state 和权限。
- [x] 2.3 新增 profile list/show/use 及 CLI registry/dispatch/JSON 输出，区分默认、选择、已安装业务；use 只写本机选择。
- [x] 2.4 新增 profile create --from 和 profile import --file，验证重名、旧 location 拆分及路径冲突，事务失败不留下引用或业务文件。
- [x] 2.5 更新 remove 的跨业务引用检查和权限处理；验证定向 add/remove/verify/branch 不访问其他业务仓库。

## 3. 显式迁移与初始化

- [x] 3.1 修改 shared-initializer.js：新 init 输出 v2 和默认业务文件，支持首个业务命名，已有 v2 保留本机选择与团队默认项。
- [x] 3.2 实现共享 v1 内联项目迁移与备份；保留 UUID、来源、分支、context、allowUpdateLatest、绑定，所有源写入在一个事务中。
- [x] 3.3 实现旧 projects.ref 当前文件迁移和额外业务显式导入指引，不自动扫描合并未知 YAML；验证迁移失败恢复及原文件保留。
- [x] 3.4 更新生成忽略规则/诊断，确保 codew-projects 文件可共享且不误写为生成物；保留用户 Git 索引和忽略规则。

## 4. 项目来源和输入解析

- [x] 4.1 新建 project-repositories.js，实现受支持远程 URL 校验、凭据拒绝/脱敏、保守来源比较和 Git remote 读取。
- [x] 4.2 拆分 project add 纯输入解析与本地验证；支持 URL 位置输入、--branch/--repository/--remote，明确选项互斥、单/多/无 remote 行为。
- [x] 4.3 扩展 project-file/projects-file/stdin 的远程记录，保留本地格式、大小限制、非交互确认和批次冲突检测；添加全部入口测试。
- [x] 4.4 增加 project repository set，当前业务定向写入和跨业务来源冲突校验；bind 增加来源对照警告但保留显式本机目录优先权。

## 5. 仓库获取与恢复

- [x] 5.1 新建 project-acquisition.js 纯计划接口，推导工作区同级目标，聚合 reuse/clone/blocked/recover，检查已有绑定、路径碰撞与项目名适用性。
- [x] 5.2 实现无交互 Git clone、超时/取消和目标分支检查；保留用户 Git/SSH 凭据机制，拒绝 shell 拼接；测试分支不存在和认证失败。
- [x] 5.3 实现唯一 staging、目标锁、所有权记录、占用复检和最终落地；验证符号链接、跨平台目录段、外部目标竞争和无权写入。
- [x] 5.4 实现获取恢复记录、每项目绑定检查点及输入指纹复检；覆盖 clone 后中断、A 成功 B 失败、无法验证的已有目录不认领。
- [x] 5.5 集成远程 project add：全部获取完成后一次配置/权限事务；失败保留仓库且不登记半批项目，重试同一批次可以验证复用。

## 6. 安装编排与诊断

- [x] 6.1 将 installWorkspace 拆为静态预检、获取执行、重新规划产物和应用；保留 plan/apply 产物阶段 API 合同，local 指纹在获取后重新采集。
- [x] 6.2 实现无网络/无持久写的 dry-run，返回当前业务、绝对路径和未验证远程项；不对尚未创建目录执行实体权限校验。
- [x] 6.3 记录 appliedProfile、当前业务内容和有效绑定摘要；加入引用文件/选择的并发检测，保持旧成功记录与期望不一致时的未安装诊断。
- [x] 6.4 统一 init/install/update 调用链、effects 元数据、结果和保留副作用报告；force 不扩展到仓库覆盖，已绑定目录不自动更新分支或代码。
- [x] 6.5 改造 doctor/profile list/show 以展示业务来源、期望/已安装业务、缺绑定/缺来源/来源不确定和额外授权；说明 submodule/LFS 及代码准备边界。

## 7. 集成验收与制品更新

- [x] 7.1 新增两台机器多业务集成测试：共享文件一致，本机选择/绑定独立，默认业务自动克隆，切业务后显式协调分支再安装。
- [x] 7.2 增加 init → 本地 add → install 回归；覆盖所有输入方式且不再要求额外 bind，重复安装文件时间戳和 Git 状态稳定。
- [x] 7.3 扩展配置/权限/产物失败注入，验证批量事务、其他业务绑定、克隆检查点和原成功状态；校验外部输入变化时拒绝旧计划。
- [x] 7.4 更新 Agent 添加项目和分支 Skills、双语 README/用户指南、CLI 帮助/补全和制品 manifest 校验信息，所有示例命令通过注册表检查。
- [x] 7.5 核对前置 shared-workspace-install 与本变更的规格覆盖顺序；运行架构检查、npm run check、OpenSpec 严格校验和 git diff --check，记录真实结果。
