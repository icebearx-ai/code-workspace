# Code Workspace

**简体中文** | [English](README.en-US.md)

Code Workspace 是面向 AI 编程工具的本地多项目注册表和安全边界层。它帮助 Agent 识别当前工作区包含哪些 Git 仓库，按项目名控制工作范围，并检查项目分支与目录授权。

它提供：

- 多项目注册、发现和定向校验；
- 注册分支与实际 Git 分支的一致性检查；
- Claude Code、Codex、Cursor、Windsurf、Gemini CLI 和 DeepSeek 的 Agent 集成；
- Claude Code 与 Codex 的项目目录授权管理；
- Workspace 初始化、更新和健康诊断。

Code Workspace 不提供扩展系统、扩展 Registry、扩展运行时或监控能力，也不会在普通任务中修改项目源代码。

## 环境要求

- Node.js 20.19.0 或更高版本
- 每个待注册项目必须是 Git 仓库

## 安装

```bash
npm install -g @icebearx-ai/code-workspace@latest
codew --version
```

安装后会提供两个等价命令：

```bash
codew --help
code-workspace --help
```

推荐使用 `codew`。

## 初始化

在工作区根目录执行：

```bash
cd /absolute/path/to/workspace
codew init .
```

交互式初始化会询问工作区名称、语言和需要集成的 Agent 工具。

非交互式初始化：

```bash
codew init . \
  --tools claude,codex \
  --language zh-CN \
  --yes
```

可用工具：

```text
claude, codex, cursor, windsurf, gemini, deepseek, none, all
```

默认选择 `claude,codex`。使用 `--tools none` 可以只初始化项目注册表，不安装 Agent 集成。

自动化场景可追加 `--json`，但 JSON 模式的写操作仍需要 `--yes`：

```bash
codew init . --tools none --language zh-CN --yes --json
```

### 初始化会创建什么

- `codew.json`：提交到 Git 的团队配置，包含身份、语言、精确 CLI 版本、工具与业务配置引用；
- `.codew/local.json`：本机项目绝对路径绑定，不提交；
- `.codew/state.json`：本机安装状态和文件基线，不提交；
- `.codew/config.yaml`、`.codew/config-projects.yaml`：自动生成的兼容配置，不要手工修改；
- `USER_GUIDE.md`：面向用户的简明使用指南；
- 所选 Agent 的 Workspace Skills 和 SessionStart Hook，以及受支持 Adapter 的 Command 别名；
- 所选 Agent 的集成文件；项目注册时同步维护 Claude Code / Codex 的目录授权；
- `.gitignore` 中仅自动维护 `/.codew/` 忽略规则；指南、Skills 和 Agent 配置是否提交由团队决定。

Code Workspace 不会生成 `AGENTS.md`、`CLAUDE.md`、`openspec/`、扩展或监控 Hook。`AGENTS.md` 始终归用户所有。

SessionStart Hook 只注入静态使用说明，不扫描项目、不检查分支，也不报告 Workspace 状态。Hook 执行环境必须能通过 `PATH` 找到 `codew`；迁移全局安装目录或切换 Node 版本后，应重新安装并运行 `codew doctor`。

## 团队共享与安装

`init` 创建、迁移或调整共享配置，再尝试安装。`install` 根据当前业务恢复工作区，不询问语言、工具或业务，不修改共享声明，也不需要 `--yes`。

`codew install` 在终端动态显示当前阶段、项目就绪数量、正在克隆或恢复的项目以及已用时间。重定向输出或在 CI 中运行时，进度写入 stderr，使用普通阶段日志，并在等待时每 10 秒更新一次；`--json` 模式保持纯 JSON 输出。`--dry-run` 只显示检查进度，完成后明确标记为预览。

提交 `codew.json`、`codew-projects/` 下所有被引用的业务文件和 `.gitignore`。同事 clone 工作区后安装 `codewVersion` 指定的精确 CLI 版本，再执行：

```bash
codew install --dry-run
codew install
codew doctor
```

有远程地址但没有本机绑定的项目会自动 clone。默认目录与工作区同级：

```text
work/
├── team-workspace/                  # 配置仓库
│   ├── codew.json
│   ├── codew-projects/
│   │   ├── default.yaml
│   │   └── business02.yaml
│   └── .codew/                      # 本机状态，不提交
└── team-workspace-projects/
    └── payments/                    # 独立 Git 仓库
```

已有自己的项目目录时，先显式绑定。绑定优先于默认 clone 位置；失效绑定和来历不明的已有目标目录会报错，`--force` 也不会覆盖仓库。

```bash
codew project bind payments /absolute/path/to/payments --yes
codew install
```

主声明使用 schemaVersion 2，示例中的 `codewVersion` 要替换为实际发布版本：

```json
{
  "schemaVersion": 2,
  "codewVersion": "0.1.0",
  "workspace": {
    "name": "payments-workspace",
    "uuid": "123e4567-e89b-42d3-a456-426614174000",
    "language": "zh-CN"
  },
  "tools": ["claude", "codex"],
  "projects": {
    "defaultProfile": "default",
    "profiles": {
      "default": { "ref": "codew-projects/default.yaml" },
      "business02": { "ref": "codew-projects/business02.yaml" }
    }
  }
}
```

业务文件保存完整的项目声明，不支持隐式继承，不含本机 location：

```yaml
schemaVersion: 1
projects:
  - name: payments
    repository: git@example.com:team/payments.git
    branch: main
    type: backend
    context: 支付服务
    allowUpdateLatest: false
```

本机配置单独保存当前业务和绝对路径：

```json
{"schemaVersion": 2, "activeProfile": "default", "projects": {"payments": {"location": "/absolute/path/to/payments"}}}
```

### 切换业务

```bash
codew profile list
codew profile create business02 --from default --yes
codew profile show business02
codew profile use business02 --yes
codew profile apply business02 --dry-run --json
codew profile apply business02 --yes
```

创建业务只复制共享声明；用户可以编辑新的业务 YAML 设置分支和上下文。`profile use` 只改变本机选择，不改变团队默认业务或 Git 分支。没有本机选择时使用 `defaultProfile`，已选择业务被删除时报错而不自动回退。同名项目跨业务代表同一仓库、复用一个本机目录；来源冲突会报错。

`profile apply` 是显式的完整激活流程：根据目标 profile 自动推导项目列表，先完整预检，再切换需要协调的分支、验证分支一致、写入本机选择并执行 `install`。任一项目在预检阶段失败时不会修改分支或本机选择。日常可先运行 `--dry-run --json` 查看完整计划；重复执行同一 profile 会跳过已一致分支并保持幂等。

选择业务后，对已有且分支不匹配的项目显式协调，再安装：

```bash
codew project branch use-registered payments --remote origin --yes
codew install
```

`--remote origin` 明确授权 fetch；分支已在本地时可省略。未提交修改沿用分支命令的保护规则。首次 clone 检出声明分支，重复 install 不 fetch/pull/reset、不切换已有分支。切换业务的第一版用于轮流开发；并行开发请使用独立工作区/目录，不会自动创建 Git worktree。

### 远程与本地登记

```bash
codew project add git@example.com:team/payments.git --name payments --branch main --type backend --context "支付服务" --yes
codew project repository set payments git@example.com:team/payments.git --yes
```

远程添加必须指定分支。本地添加使用实际分支；可以指定 `--remote origin` 或 `--repository <url>`，两者互斥。只有一个 remote 时自动采用其地址；多个 remote 要显式选择；无 remote 的 Git 项目可以添加，但其他成员必须先绑定或补充共享来源。设置 repository 不修改本机 Git remote。显式绑定的 fork/SSH 别名若无法确认来源会告警，不被自动替换。

支持 HTTPS、SSH URL 和 Git SCP 地址；共享 URL 不得包含密码或 Token。私有仓库使用本机 Git/SSH 凭据，缺少无交互访问能力时安装失败，不等待认证输入。安装不递归准备 submodules，不安装依赖或执行业务脚本；Git LFS 使用本机 Git 过滤器，用户需确认完整内容。相同分支不保证成员处于同一 commit，本版不提供 lock 文件。

静态阻塞项在 clone 前检查。A 获取成功、B 失败时保留 A；重试继续处理缺失项目。批量 add 的配置与权限仍一次提交，失败不留下半批声明，但已获取目录可能保留，错误会报告恢复信息。安装成功状态只在所有步骤成功后更新。

### 迁移与维护

现有 schemaVersion 1 内联声明继续可读，install 不迁移共享源。通过 `codew init --yes` 显式升级；旧 YAML 迁移读取实际 `projects.ref`，备份至 `.codew/backups/`，保留 UUID、语言、项目字段和路径。额外业务文件逐份导入：

```bash
codew profile import business02 --file .codew/config-projects_business02.yaml --yes
```

导入剥离 location 到本机绑定；同名项目路径冲突时整体失败，用户需统一目录或使用独立工作区。旧文件保留。`.codew/config.yaml` 和 `.codew/config-projects.yaml` 只是兼容投影；权威业务文件位于 `codew-projects/`。

团队修改语言使用 `codew init --language en-US --yes`。升级 CLI 后显式执行 `codew init --codew-version <version> --yes` 更新版本约束。`update` 继续作为 install 的弃用别名。init 若保存配置后安装失败，会分别报告两个阶段，解决问题后重试 install。

生成物不能替代团队自定义 `AGENTS.md`、Skills 和混合 Agent 配置。重新执行 `codew init --yes` 会将旧 codew 托管忽略块收缩为 `/.codew/`，保留块外的用户规则。`.claude/settings.local.json` 和 `.codex/config.toml` 可能包含本机绝对路径，需要时自行添加忽略规则。忽略规则不会取消已有 Git 跟踪；工具也不会自动改用户的宽泛忽略规则，doctor 会提示被忽略的共享源。

## 注册项目

推荐通过 Agent Skill 添加项目。也可以直接告诉 AI“把这个本地项目或远程仓库添加到工作区”，无需记住技能名称。

内置 `code-workspace-cli` 技能为 AI 提供按需查阅的命令选择、参数和故障处理参考；添加项目和分支协调仍由对应专用技能组织。已有工作区使用包含该技能的 CLI 版本执行 `codew install` 后，在新会话中使用。

Claude Code：

```text
/codew:add-projects /absolute/path/to/project
```

Codex：

```text
$codew-add-projects /absolute/path/to/project
```

也可以直接使用 CLI。先检查项目：

```bash
codew project inspect /absolute/path/to/project
```

然后注册单个项目：

```bash
codew project add /absolute/path/to/project \
  --name payments \
  --type backend \
  --context "支付服务；负责交易、退款与对账。" \
  --yes
```

注册分支会自动读取当前 Git 分支。`type` 和 `context` 用于帮助 AI 理解项目职责和代码导航范围。

### 批量注册

准备项目记录文件，例如 `/tmp/projects.json`：

```json
{
  "schemaVersion": 1,
  "projects": [
    {
      "name": "payments",
      "location": "/absolute/path/to/payments",
      "branch": "main",
      "type": "backend",
      "context": "支付服务；负责交易、退款与对账。",
      "allowUpdateLatest": true
    }
  ]
}
```

执行：

```bash
codew project add --projects-file /tmp/projects.json --yes
```

批量文件中的 `branch` 必须与项目当前实际分支一致。项目路径必须使用绝对路径，并通过真实路径检查。

团队项目字段写入当前业务引用文件，绝对路径写入 `.codew/local.json`。项目添加、删除以及 `project branch accept-actual` 会修改共享配置，提交前请审查差异。不要编辑 `.codew/` 中的派生 YAML。

## 查看与校验项目

```bash
# 列出所有已注册项目
codew project list

# 查看指定项目
codew project show payments

# 校验项目路径、注册分支和运行状态
codew project verify payments

# 移除项目，并撤销其目录授权
codew project remove payments --yes
```

`codew project show <project-name>` 需要准确的已注册项目名，不支持模糊搜索。项目尚未注册时，请提供其绝对路径并重新添加。

## 分支一致性

注册分支是 Workspace 的期望状态，实际分支是 Git worktree 的当前状态。

```bash
# 查看注册分支与实际分支
codew project branch inspect payments

# 只检查两者是否一致
codew project branch verify payments

# 切换到注册分支
codew project branch use-registered payments --yes

# 接受当前实际分支，并更新注册记录
codew project branch accept-actual payments --yes
```

`use-registered` 默认只切换到已存在的本地分支，并要求 worktree 干净。本地分支缺失且有唯一远程跟踪分支时，预检会输出可直接执行的重试命令。`--allow-remote` 使用已有的远程跟踪分支。需要显式 fetch 时使用 `--remote <name>`。

```bash
codew project branch use-registered payments --allow-remote --yes
```

批量 `use-registered` 和 `profile apply` 在切换前汇总分支、工作树、写权限及 Git 索引锁的阻塞。有已知阻塞时，整批停在切换前。JSON 的 `data.preflight.writeScope` 列出计划写入的项目和路径，以及是否需要联网。

### 更新到最新 upstream

新注册项目会默认写入 `allowUpdateLatest: true`。需要关闭自动更新时，可将该字段设为 `false`：

```yaml
- name: payments
  # 其他已有字段...
  allowUpdateLatest: false
```

```bash
codew project branch update-latest payments
```

该命令仅在分支一致、worktree 干净且 upstream 可快进时执行 fast-forward。Code Workspace 不执行 stash、reset、rebase、非 fast-forward merge，也不处理冲突或编辑项目源代码。

## Agent 目录授权

```bash
codew permissions apply payments --yes
```

该命令展示授权计划，只补齐指定项目缺失的目录授权，并验证结果。它不会撤销额外目录。

使用 `--all` 才会处理整个 Workspace：

```bash
codew permissions apply --all --yes
```

目录授权目前由 Claude Code 和 Codex Adapter 提供。其他受支持工具仍可使用 Skills 和 SessionStart Hook。

## 更新、语言与诊断

```bash
# 更新 Code Workspace 托管内容
codew install

# 切换 Workspace 语言
codew init --language en-US --yes

# 查看当前 Workspace 语言
codew language

# 检查安装、配置、项目、权限和 Hook 健康状态
codew doctor
```

`codew install` 会补齐和更新生成物、合并工具集成并补齐已绑定项目的目录授权，保留用户自己的配置和额外授权。未知修改会在写入前报冲突；`--force` 仅用于审查后覆盖已有 codew 受管理文件。`--dry-run` 只输出计划。

`codew update` 已弃用，无编辑选项时转发 `install`；旧的 `update --language/--tools` 会提示改用 `init`。

需要机器可读结果时，可为只读命令追加 `--json`：

```bash
codew project list --json
codew doctor --json
```

## Shell 补全

```bash
codew completion --shell bash
codew completion --shell zsh
```

将输出内容保存或加载到对应 Shell 的补全配置中。

## 常见问题

### `WORKSPACE_NOT_FOUND`

当前目录不是 Code Workspace。进入已初始化的 Workspace，或先执行：

```bash
codew init .
```

### `PROJECT_BRANCH_MISMATCH`

注册分支与实际分支不一致。先检查：

```bash
codew project branch inspect payments
```

然后由用户选择 `use-registered`、`accept-actual`，或手动处理后重新验证。

### `WORKSPACE_PERMISSION_MISSING`

所选项目的目录尚未授权给 Agent：

```bash
codew permissions apply payments --yes
```

### SessionStart Hook 找不到 `codew`

确认全局安装目录仍在 `PATH` 中，然后运行：

```bash
codew doctor
```

## 安全边界

- 项目路径必须来自用户明确输入，不能通过模糊搜索猜测；
- Code Workspace 只在显式指定的项目范围内执行校验或变更；
- 分支切换要求 worktree 干净；
- 远程分支创建和指定远程 fetch 必须显式开启；
- 普通命令不会 stash、reset、rebase 或非 fast-forward merge；
- 权限命令只补齐缺失授权，不擅自扩大或撤销范围；
- `.codew/` 默认加入 `.gitignore`，不应提交本地 Workspace 状态。

## 开发

```bash
npm ci
npm test
npm run pack:check
node scripts/check-cli-architecture.js
npm run check
```

从源码运行 CLI：

```bash
npm run cli -- --help
node bin/code-workspace.js --version
```

## 设计决策

架构决策和被明确否决的方案记录在 [`docs/design-decisions.zh-CN.md`](docs/design-decisions.zh-CN.md)。修改项目作用域、Agent 集成、CLI 合同、权限或 Hook 生命周期语义时，必须同步维护该决策账本。

版本变化记录在 [`CHANGELOG.md`](CHANGELOG.md)。

## License

MIT
