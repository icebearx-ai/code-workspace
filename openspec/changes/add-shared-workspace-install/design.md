## Context
当前本机 YAML 为配置源，init/update 分别维护产物，部分工具 Skills 未纳入统一事务。

## Goals / Non-Goals
Goals: 按共享声明确定性安装，所有写入口一致，支持旧格式迁移及明确冲突。
Non-Goals: 自动 clone/fetch、自动下载 CLI、外部模板和 lock 文件。

## Decisions
- codew.json schemaVersion 1 保存精确 CLI 版本、工作区 UUID/语言、tools、无绝对路径的项目声明；name 为绑定键。local.json 保存绝对路径，state 保存成功摘要和产物基线。
- 新格式读取共享声明与本机绑定；旧 YAML 只作兼容投影和迁移输入。定向操作只检查选中仓库。
- init 保存用户确认的声明，再调用同一 installer；install 不交互、不修改声明、不自动切换分支。配置保存成功但安装失败分别报告。
- installer 先生成完整计划，在工作区写锁内应用，最终提交 state；所有工具 Skills 与孤立旧产物均纳入事务。
- Hook/权限混合文件保留用户内容；只自动清理归属明确的产物，多余授权报告而不自动撤销。
- 共享配置编辑命令与安装使用同一工作区锁；保留现有锁竞争快速失败约定，返回 INIT_ALREADY_RUNNING 并提示稍后重试；计划记录指纹以检测外部修改。重复安装不重写相同内容。
- init 维护精确的生成物忽略规则；混合用户文件不自动隐藏，已经跟踪的文件只报告，不改 Git 索引。

## Risks / Trade-offs
- 旧用户直接编辑 YAML → 迁移备份；新版明确派生文件冲突。
- 精确版本包含预发布后缀 → 不复用当前忽略后缀的 compareVersions 检查共享版本。
- 文件事务非崩溃原子性 → 最后提交成功状态并允许重试修复。

## Migration Plan
init 在没有共享声明时读取旧 config、实际 projects.ref 与 state，校验后备份并拆分；已有声明不被旧 YAML 覆盖。update 无编辑选项转发 install，编辑选项明确提示 init。
