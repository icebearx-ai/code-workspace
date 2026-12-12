# Changelog

Code Workspace 的所有重要变更都记录在此文件中。

格式基于 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，版本遵循 [Semantic Versioning](https://semver.org/spec/v2.0.0.html)。

## 0.1.0

Code Workspace 的初始版本为 AI 编程工具提供多项目 Git 工作区管理。团队可以共享项目和分支配置，成员可在各自机器上恢复工作区，并按项目校验分支和管理 Agent 目录授权。运行环境要求 Node.js 20.19.0 或更高版本。

### 团队工作区

- `codew init .` 创建工作区。团队可提交 `codew.json` 和 `codew-projects/` 下的业务配置。`codew.json` 固定 CLI 版本，本机项目绝对路径与当前业务保存在 `.codew/local.json`。
- `codew install` 根据团队配置无交互地安装、同步或修复工作区，支持 `--dry-run`、分阶段进度和 `--json` 输出。托管文件写入失败时回滚，已成功克隆的仓库可在重试时复用。
- `codew doctor` 检查工作区的配置、绑定、项目、目录授权和 Hook。

### 项目与分支

- 支持通过 Git 地址注册远程项目。`install` 会为缺少本机绑定且已声明仓库来源的项目克隆并检出指定分支。已有仓库可用 `codew project bind` 绑定，共享仓库地址可用 `codew project repository set` 更新。
- `codew project verify` 校验指定项目。添加、移除项目或接受实际分支时，会同步更新当前业务配置。
- 支持管理多个业务配置。`codew profile use` 只更新本机业务选择。`codew profile apply <name>` 会先预检目标业务，再协调项目分支、验证、保存选择并执行安装，支持 `--dry-run` 和显式启用远程操作。
- 批量分支切换在写入前检查工作树、写权限和 Git 索引锁。`codew project branch update-latest` 读取项目的 `allowUpdateLatest`，仅在注册分支一致、工作树干净且 upstream 可快进时更新。新注册项目默认启用该策略。

### Agent 集成

- 支持 Claude Code、Codex、Cursor、Windsurf、Gemini CLI 和 DeepSeek。内置 Skills 提供项目注册、分支协调和 CLI 参考，SessionStart Hook 在新会话中加载静态使用说明。
- Claude Code 和 Codex 支持按项目补齐目录授权。可用 `codew permissions apply <project>` 授权指定项目，或显式使用 `--all` 处理整个工作区。
