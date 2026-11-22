# 词课堂在线版：上线前审查包

## 1. 项目说明

见 [PROJECT.md](PROJECT.md)。本次仅审查在线版，不包含桌面版和 Windows 包。

## 2. 关键目录树

```text
wordclass-online/
├── package.json                         — 定义工作区命令、演示入口和检查命令。
├── db/migrations/
│   ├── 001_workspace.up.sql             — 初始化工作区、账号、学生等基础表和 RLS。
│   ├── 005_reviews.up.sql               — 定义复习任务、课程关联和访问策略。
│   ├── 006_review_schedule_edits.up.sql  — 增加排期版本、取消状态和相应更新权限。
│   ├── 008_subscriptions.up.sql          — 定义订阅有效期、收款记录和数据库权限。
│   ├── 010_wordbook_catalog.up.sql       — 建立系统词库目录和租户副本关系。
│   └── 011_staff_credentials.up.sql     — 增加凭据版本、行锁和受限的密码重置函数。
└── apps/server/
    ├── src/
    │   ├── main.ts                      — 服务启动入口。
    │   ├── app.ts                       — 组装 Fastify、请求边界、会话入口和路由。
    │   ├── auth.ts                      — 验证密码、创建和查找工作区会话。
    │   ├── db/workspace.ts              — 管理租户事务、角色上下文和订阅写入限制。
    │   ├── workspace-routes.ts          — 管理学生、负责人、成员和工作区词库。
    │   ├── platform-routes.ts           — 管理平台登录、工作区、续费和系统词库。
    │   ├── lesson-routes.ts             — 处理课堂版本、进度写入、复习日程和结果。
    │   ├── lesson-engine/reducer.ts     — 定义课堂阶段与动作的状态转换。
    │   └── review-plan.ts               — 计算 5/10 次计划和重排日期。
    ├── web/
    │   ├── app.js                       — 教师工作台、学生名单、抗遗忘导航和弹窗。
    │   ├── classroom.js                 — 串行提交课堂动作并处理版本冲突与结课。
    │   ├── teaching/index.tsx           — 暴露课堂组件及前后端共用的计划计算。
    │   └── platform.js                  — 渲染平台管理工作台。
    └── test/
        ├── demo.ts                      — 启动使用临时 PostgreSQL 的本地演示。
        ├── workspace.test.ts            — 覆盖租户权限、课堂、复习和迁移流程。
        ├── production-entry.test.ts     — 验证生产代理边界与会话 Cookie。
        └── backup.test.ts               — 定义备份恢复、授权和租户隔离的验收用例。
```

## 3. 高风险文件清单

| 优先级 | 文件 | 风险类型 | 审查重点 |
|---|---|---|---|
| P0 | `apps/server/src/app.ts` | 安全 / 接口 | 检查生产代理信任边界、来源校验，以及两套会话的 Cookie 设置和清除是否一致。 |
| P0 | `apps/server/src/db/workspace.ts` | 安全 / 数据 | 检查 RLS 上下文是否限定在事务内，及订阅、停用和凭据变更在并发写入时是否生效。 |
| P0 | `db/migrations/011_staff_credentials.up.sql` | 安全 / 数据 | 检查 `SECURITY DEFINER` 函数的授权范围、租户约束、锁顺序和最小权限。 |
| P0 | `apps/server/src/auth.ts` | 安全 / 逻辑 | 检查登录与重置并发时旧凭据是否仍能创建有效会话，以及注销和撤销是否完整。 |
| P1 | `apps/server/src/lesson-routes.ts` | 逻辑 / 数据 / 性能 | 检查重试写入、复习重排、负责人或词库权限变动与写入的并发，以及日程统计与分页是否一致。 |
| P1 | `apps/server/src/workspace-routes.ts` | 安全 / 接口 / 数据 | 检查负责人变更与资料更新是否分离，以及同租户校验、名额限制和过期只读是否覆盖写入路径。 |
| P1 | `apps/server/src/platform-routes.ts` | 安全 / 数据 / 逻辑 | 检查平台权限隔离、续费重放与日期计算，以及系统词库发布和开户并发时的副本一致性。 |
| P1 | `apps/server/src/main.ts` | 安全 / 接口 | 检查生产启动是否默认拒绝不安全配置，以及监听地址、代理设置和数据库角色是否符合部署要求。 |

## 4. 从初版到现在的变更摘要

- **课堂**：加入五词一组的教学流程、可恢复草稿、提交版本控制、单词笔记与 PDF 练习单。
- **进度**：结课统一写入学习结果，复习标记为「不会」的词会在后续学前检测中优先出现。
- **抗遗忘**：从结课生成 5/10 次计划，扩展到单次改期、取消、按课重排，以及主导航的今日总数、待复习、已完成和单列逾期。
- **机构**：加入管理员、教师、教务分权和按负责老师筛选，支持移交学生且保留其词库、草稿、记录和进度。
- **平台与订阅**：加入独立平台后台、工作区开通与停用、学生上限、手动续费和过期只读。
- **词库**：加入系统总词库与工作区私有词库、分类、多格式导入、重命名，以及保留原有引用的目录升级。
- **上线准备**：加入凭据版本与撤销相关的数据库基础及验证用例，但生产代理、密码重置接口和备份恢复尚未验收。
