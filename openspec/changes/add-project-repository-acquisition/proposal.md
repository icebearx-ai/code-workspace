## Why

团队成员目前必须自行准备每个仓库并绑定才能安装工作区；同时，新的共享声明只保留一份项目数组，未承接旧 `projects.ref` 的多业务配置切换场景。需要先恢复可共享的业务配置集，再让安装按当前业务获取缺失项目，保留开发者已有目录和分支操作边界。

## What Changes

- 新建工作区采用 `codew.json` schemaVersion 2：登记业务配置集、默认业务及各自的项目文件引用；业务项目文件包含仓库地址、目标分支和上下文，不包含本机路径。
- 本机配置保存当前业务和项目目录；不同成员选择业务不产生共享配置修改。同名项目跨业务复用目录，第一版面向轮流开发。
- 新增 `profile list/show/use/create/import` 命令，恢复多文件选择和维护闭环；项目新增、删除、接受实际分支只修改当前业务。
- `project add` 支持本地 Git 目录和远程地址，保留现有 JSON 批量入口；无 remote 的本地仓库可以登记，但明确报告无法自动恢复。
- `install` 无交互地克隆当前业务缺少的仓库，默认使用工作区同级的 `<工作区目录名>-projects/<项目名>`；显式本机绑定优先，不认领来历不明的已有目录。
- 仓库获取可重试，配置产物仍按原事务安装；安装不 pull、不 reset、不切换已有仓库分支；`update` 继续作为安装兼容别名。
- **BREAKING（显式迁移后）**：v2 共享项目声明从内联数组改为被引用文件，需提交 `codew.json` 和所有引用文件。保留 v1 读取；只有 `init`/显式配置迁移写入 v2，`install` 不升级共享声明。
- 不加入 commit 锁文件、自动 worktree 管理、业务切换时自动批量切分支、自动依赖安装或自定义克隆根目录设置。自定义位置继续通过 bind 支持。

## Capabilities

### New Capabilities

- `workspace-project-profiles`: 共享业务配置集、本机业务选择、有效配置解析、定向写入、迁移和诊断。
- `project-repository-acquisition`: 本地/远程登记、来源识别、同级目录获取、无交互安装、重试和失败边界。

### Modified Capabilities

- `project-config-reference`: 增加共享业务引用文件的读取和定向写入规则，保留旧 YAML 引用兼容，事务覆盖实际声明源。

## Impact

- 主要代码：`workspace-manifest.js`、`local-bindings.js`、`effective-config.js`、`config.js`、`shared-configuration.js`、`shared-initializer.js`、`installer.js`、`project-bindings.js`、`project-configuration.js`、`doctor.js`、项目与分支 CLI、registry、renderer、CLI dispatch。
- 新增业务配置解析/写入、仓库来源解析、仓库获取计划与执行模块；复用现有 Git 检查、分支操作、文件事务、锁与 retained-effects 报告。
- 安装开始具有外部目录和网络副作用，需要更新命令 effects 元数据、帮助、补全、Agent Skills、双语 README/用户指南和管理制品校验信息。
- 使用系统 Git，不预设增加 npm 依赖；凭据留在用户的 Git/SSH 环境。
- 基于已实现但尚未归档的 `add-shared-workspace-install`。它原有的“路径缺失即失败”和“仅旧格式支持 projects.ref”条款由本变更细化；实施前核对两份变更的规格同步顺序，避免旧规格覆盖本变更。
