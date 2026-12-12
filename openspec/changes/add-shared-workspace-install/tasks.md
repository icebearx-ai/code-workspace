## 1. 配置与安装
- [x] 1.1 实现共享声明、本机绑定、有效配置与工作区发现
- [x] 1.2 实现统一安装计划、全工具产物管理、锁与事务
- [x] 1.3 实现 init 编辑迁移、install 命令和 update 弃用兼容
## 2. 协作闭环
- [x] 2.1 接入项目添加、删除、绑定和分支接受写入
- [x] 2.2 实现 doctor 差异诊断与生成物忽略规则
## 3. 验证与交付
- [x] 3.1 添加团队恢复、冲突、迁移、定向操作和失败回滚测试
- [x] 3.2 更新中英文文档、内置模板与 manifest 哈希
- [x] 3.3 完成全量测试、打包检查、架构守卫和规格验证

## 验证结果
- `npm run check`：190 项测试，187 通过、3 项原有跳过、0 失败；npm pack --dry-run 通过。
- `node scripts/check-cli-architecture.js`：22 个命令、11 个模块、134 处文档命令引用通过。
- `openspec validate add-shared-workspace-install --strict`：通过。
- `git diff --check`：通过。
