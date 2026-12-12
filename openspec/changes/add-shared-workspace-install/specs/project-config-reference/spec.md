## MODIFIED Requirements

### Requirement: 主配置必须引用独立项目配置

For legacy workspaces without codew.json, Code Workspace SHALL require `.codew/config.yaml` to contain `projects.ref` naming one safe regular file in the same `.codew` directory and SHALL use that file as the only project registry source for legacy workspaces. Initialization SHALL use `config-projects.yaml` as the default reference filename.

#### Scenario: 初始化生成拆分配置

- **WHEN** a new empty workspace is initialized successfully
- **THEN** `.codew/config.yaml` contains the `projects.ref` object and `.codew/config-projects.yaml` exists with `schemaVersion: 1` and an empty `projects` array

#### Scenario: 自定义安全引用文件

- **WHEN** a legacy workspace has `projects.ref` set to a safe filename such as `team-projects.yaml` and that file exists in `.codew`
- **THEN** project loading and all project mutations use `.codew/team-projects.yaml`, while initialization continues to default to `config-projects.yaml`

#### Scenario: 内联项目配置被拒绝

- **WHEN** a legacy configuration contains `projects` as an array or omits the required reference
- **THEN** configuration loading fails with a stable project-reference diagnostic and does not infer or merge a project source

#### Scenario: 引用文件无效

- **WHEN** a legacy workspace has `projects.ref` missing, naming an unsafe path or reference, or resolves to a missing/non-regular file
- **THEN** configuration loading fails with a diagnostic containing the main configuration file, referenced path, and remediation

### Requirement: 项目配置文件必须使用独立版本和现有项目记录

The legacy or generated project configuration file SHALL be a YAML object with `schemaVersion: 1` and an array-valued `projects` member; each active record SHALL preserve the existing non-empty `name`, `location`, `branch`, `type`, and `context` fields.

#### Scenario: 合法项目配置被解析

- **WHEN** the referenced file contains the required version and projects array
- **THEN** configuration projections expose the same normalized `config.projects` array currently consumed by project commands

#### Scenario: 项目配置格式错误

- **WHEN** the referenced file cannot be parsed, has an unsupported version, or its `projects` member is not an array
- **THEN** the projects configuration domain is invalid with a stable diagnostic tied to the referenced file

### Requirement: 现有项目 CLI 语义保持不变

Project add, remove, list, show, verify, permission synchronization, and branch commands SHALL retain their existing arguments, confirmation policy, result shape, and logical behavior while reading and writing the referenced project file in legacy workspaces. In shared workspaces, mutations SHALL update codew.json and local bindings and regenerate compatibility YAML; accept-actual SHALL update the shared branch. `project add` SHALL additionally accept an explicit `--stdin` batch input mode without changing the behavior of its existing path, `--project-file`, or `--projects-file` input modes.

#### Scenario: 项目新增只更新项目文件

- **WHEN** a confirmed `project add` adds a non-conflicting project to a legacy workspace
- **THEN** the project appears in the referenced project file, `config.yaml` keeps the same reference, and the existing postcondition and permission verification run

#### Scenario: 从 stdin 批量新增项目

- **WHEN** `project add --stdin --yes --json` receives a valid schema-version-1 batch JSON document on stdin
- **THEN** the command validates and adds every non-conflicting project through the existing confirmation, permission planning, transaction, verification, and rollback contract

#### Scenario: stdin 输入模式互斥

- **WHEN** `project add --stdin` is combined with a positional path, `--project-file`, or `--projects-file`
- **THEN** the command fails with `PROJECT_INPUT_MODE_CONFLICT` before reading stdin or changing any file

#### Scenario: stdin 非交互确认

- **WHEN** `project add --stdin` is invoked without `--yes`
- **THEN** the command fails with `CLI_CONFIRMATION_REQUIRED` before consuming stdin or changing any file

#### Scenario: 空或超限 stdin

- **WHEN** stdin is empty or exceeds the supported input size limit
- **THEN** the command fails with `PROJECT_INPUT_EMPTY` or `PROJECT_INPUT_TOO_LARGE` respectively and does not change any file

#### Scenario: 非法 stdin JSON

- **WHEN** stdin cannot be parsed as JSON or does not contain a valid non-empty project batch
- **THEN** the command fails with the existing stable project input diagnostic and does not change any file

#### Scenario: 项目删除仍然删除记录

- **WHEN** a confirmed `project remove` removes a registered project
- **THEN** the project is removed from the referenced project file and the existing permission revoke behavior is preserved

#### Scenario: 分支更新写入项目文件

- **WHEN** `project branch accept-actual` successfully updates a registered branch
- **THEN** the matching registered branch changes in the authoritative project source and its generated projection, with stale-plan detection and postcondition verification preserved

### Requirement: 跨文件写入必须具备事务和验证

Any project configuration mutation SHALL snapshot and restore every configuration file it can change, apply the existing permission transaction, verify the persisted logical project array, and commit only after all postconditions pass.

#### Scenario: 项目文件写入失败时回滚

- **WHEN** a project configuration or permission stage fails after mutation begins
- **THEN** the previous `config.yaml`, referenced project file, and permission files are restored and the result reports the stable update failure

#### Scenario: 并发修改被拒绝

- **WHEN** the referenced project file changes after a project mutation plan is prepared
- **THEN** the operation fails with stale-plan/conflict diagnostics and does not overwrite the newer project configuration

### Requirement: 文档必须说明唯一的拆分格式

README.md SHALL document codew.json and local.json as the new authoritative format, describe YAML as generated compatibility projections, and document legacy projects.ref migration. Legacy inline arrays SHALL remain unsupported.

#### Scenario: 用户可按文档创建配置
- **WHEN** a user reads the configuration documentation
- **THEN** it explains shared versus local fields, install, bind and legacy migration
