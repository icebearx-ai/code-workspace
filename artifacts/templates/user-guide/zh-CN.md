# Code Workspace 用户指南

在工作区目录中运行以下命令，并从该目录启动 Codex 或 Claude Code。

## 1. 开始使用

**加入已有团队工作区**：clone 工作区后，执行：

```bash
codew install
```

配置中的远程项目会自动下载到工作区旁的 `<工作区目录名>-projects/`。

已有本地项目、希望直接使用？在安装前绑定它：

```bash
codew project bind <项目名> /本地项目的绝对路径 --yes
codew install
```

**创建新工作区**：在准备好的工作区目录中执行 `codew init`，按提示选择语言和 AI 工具，再添加项目。

## 2. 添加项目

在 AI 对话中输入，将示例路径换成你的 Git 项目路径：

Codex：

```text
$codew-add-projects /absolute/path/to/project
```

Claude Code：

```text
/codew:add-projects /absolute/path/to/project
```

也可以把路径换成远程仓库地址，并告诉 AI 要使用的分支。按提示确认项目信息即可。

## 3. 开始开发

直接告诉 AI 项目名和任务，例如：“请在 easygo-backend 中修复登录接口的错误。”

不记得项目名或想查看项目信息时，在终端运行：

```bash
codew project list
codew project show <project-name>
```

## 团队协作与切换业务

- **分享工作区**：提交 `codew.json`、`codew-projects/` 中引用的业务配置和 `.gitignore`；无需提交 `.codew/`。团队自定义的说明和 Skills 也应保留。
- **拉取团队配置后**：运行 `codew install` 应用配置。已有项目的代码仍按平常方式用 Git 更新。
- **切换业务**：将下面的 `business02` 换成列表中的业务名。

```bash
codew profile list
codew profile use business02 --yes
codew install
```

需要一次完成分支协调、选择业务和安装时，先预览再执行：

```bash
codew profile apply business02 --dry-run
codew profile apply business02 --yes
```

`profile use` 不会自动切换已有项目的 Git 分支；`profile apply` 会在完整预检通过后切换必要分支并执行安装。若提示分支不匹配或工作区有未提交修改，按提示处理后重试。

## 遇到问题

先运行 `codew doctor`，按提示修复后重试 `codew install`。如果提示缺少本地目录，请使用上面的 `project bind` 命令。
