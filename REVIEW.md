# 词课堂在线版技术审查与验收

## 审查范围

项目范围、完整功能表、权限矩阵和上线计划见 [PROJECT.md](PROJECT.md)。本页以 2026-11-24 的在线版本地工作区为准。Git 基线是 `f9eb90d`，本地新增功能和迁移应一并纳入发布审查。

## 关键目录

```text
wordclass-online/
├── package.json                         — 定义工作区命令、演示入口和检查命令。
├── db/migrations/
│   ├── 001_workspace.up.sql             — 初始化工作区、账号、学生等基础表和 RLS。
│   ├── 002_lessons.up.sql               — 保存课堂草稿和学习进度。
│   ├── 003_word_notes.up.sql            — 保存学生在指定词库里的单词笔记。
│   ├── 004_academic_role.up.sql         — 增加教务角色和权限。
│   ├── 005_reviews.up.sql               — 定义复习任务、课程关联和访问策略。
│   ├── 006_review_schedule_edits.up.sql  — 增加排期版本、取消状态和相应更新权限。
│   ├── 007_platform.up.sql              — 增加平台账号、会话、工作区停用和名额。
│   ├── 008_subscriptions.up.sql          — 定义订阅有效期、收款记录和数据库权限。
│   ├── 009_builtin_wordbook.up.sql      — 增加默认系统词库及工作区副本。
│   ├── 010_wordbook_catalog.up.sql       — 建立系统词库目录和租户副本关系。
│   ├── 011_staff_credentials.up.sql     — 增加凭据版本、行锁和受限的密码重置函数。
│   ├── 012_review_feedback.up.sql       — 增加发音标记和指定日期范围的复习点评。
│   ├── 013_lesson_feedback.up.sql       — 增加正课点评。
│   ├── 014_student_profile.up.sql       — 增加年级和代课老师姓名。
│   ├── 015_private_wordbook_updates.up.sql — 授权更新自建词库词条。
│   ├── 016_staff_lifecycle.up.sql       — 增加员工停用字段与账号启停安全函数。
│   └── 017_platform_workspace_admin.up.sql — 增加平台删除工作区与管理工作区管理员安全函数。
├── scripts/
│   ├── db-snapshot.mjs                  — 数据库安全备份（0600、排除会话）与独立库恢复脚本。
│   └── provision-prod-db.sql            — 生产运行角色 wordclass_service 最小权限初始化脚本。
├── deploy/                              — Caddy 自动 HTTPS、systemd 守护与生产环境变量模板。
├── docs/deploy-runbook.md               — Ubuntu 24.04 生产部署、定时备份、迁移与回滚手册。
└── apps/server/
    ├── src/
    │   ├── main.ts                      — 服务启动入口（接入 appConfig 本地/生产校验）。
    │   ├── local-config.ts              — 本地配置与生产 HTTPS / 代理令牌 / 数据库角色校验。
    │   ├── app.ts                       — 组装 Fastify、代理边界、限流、健康检查、会话与静态资源缓存。
    │   ├── rate-limit.ts                — 登录接口滑动窗口防暴力破解限流器。
    │   ├── auth.ts                      — 验证密码、创建和查找工作区会话。
    │   ├── db/workspace.ts              — 管理租户事务、角色上下文和订阅写入限制。
    │   ├── workspace-routes.ts          — 管理学生、负责人、成员和工作区词库。
    │   ├── platform-routes.ts           — 管理平台登录、工作区、续费和系统词库。
    │   ├── lesson-routes.ts             — 处理课堂、进度、笔记、复习、反馈和导出。
    │   ├── lesson-engine/reducer.ts     — 定义课堂阶段与动作的状态转换。
    │   ├── lesson-engine/voice-window.ts — 计算当前阶段和后续词的发音加载范围。
    │   ├── youdao-dictvoice.ts          — 按需取有道音频并缓存到磁盘。
    │   ├── youdao-audio.ts              — 载入 CDN 音频清单、按词和音标匹配地址。
    │   ├── wordbook-sheet.ts            — 校验并解析导入词库。
    │   └── review-plan.ts               — 计算 1–10 次计划和重排日期。
    ├── web/
    │   ├── app.js                       — 教师工作台、学生名单、抗遗忘导航和弹窗。
    │   ├── classroom.js                 — 串行提交课堂动作并处理版本冲突与结课。
    │   ├── teaching/                    — React 课堂、复习、逐词回看和内存播放器。
    │   ├── export-ui/                   — 练习单导出和浏览器端 PDF 生成。
    │   ├── review-feedback-png.js       — 在浏览器生成正课评价和复习反馈 PNG。
    │   └── platform.js                  — 渲染平台管理工作台。
    └── test/
        ├── demo.ts                      — 启动使用临时 PostgreSQL 的本地演示。
        ├── workspace.test.ts            — 覆盖租户权限、课堂、复习和迁移流程。
        ├── youdao-audio.test.ts         — 覆盖音频清单、代取缓存和系统词库限制。
        ├── wordbook-import.test.ts      — 覆盖导入格式、预览和文件限制。
        ├── production-config.test.ts   — 覆盖生产配置校验。
        ├── production-entry.test.ts     — 验证生产代理边界与会话 Cookie。
        └── backup.test.ts               — 定义备份恢复、授权和租户隔离的验收用例。
```

## 数据和接口

| 数据 | 表或字段 | 写入和约束 |
|---|---|---|
| 工作区与成员 | `tenants`、`accounts`、`sessions` | 工作区保存订阅、名额和停用状态。账号属于单一工作区并保存一个角色。会话保存令牌哈希。工作区及账号的会话版本用于校验已登录请求。 |
| 平台与收款 | `platform_accounts`、`platform_sessions`、`workspace_payments` | 平台用独立账号和会话。续费在工作区级别加锁，登记编号用于幂等处理，金额以分保存。 |
| 学生与词库 | `students`、`student_wordbooks`、`wordbooks`、`system_wordbook_catalog` | 学生与负责老师、词库授权都受工作区限制。系统总目录和工作区副本通过目录 ID 关联。 |
| 课堂与进度 | `lessons`、`learning_progress`、`word_notes` | 课堂在 JSONB 保存阶段、原始词条、选词范围和测验结果。服务器递增草稿版本并记录最近请求编号。进度和笔记按工作区、学生、词库、词条保存。 |
| 复习与反馈 | `review_tasks`、`review_feedback`、`lessons.teacher_comment` | 复习任务按原课和序号唯一，分别保存建议日期、当前安排和实际完成时间。复习点评按学生及日期范围唯一，正课点评跟随课堂。 |

词条 ID 由 NFC 规范化后的英文和释义生成，英文匹配时忽略大小写。更新自建词库会替换词表。ID 相同的词继续沿用进度和笔记，历史课堂和复习继续读取原课快照。课堂写入、结课与复习完成分别在事务内处理。负责人移交和词库授权变更与课堂写入按同一学生加锁。 [课堂路由](apps/server/src/lesson-routes.ts) · [工作区事务](apps/server/src/db/workspace.ts)

| 接口 | 作用 |
|---|---|
| `/api/login`、`/api/logout`、`/api/me`、`/api/account/password`、`/healthz` | 工作区登录、会话、首次/自行改密与回环健康检查。 |
| `/api/teachers`、`/api/staff`、`/api/staff/:id`、`/api/staff/:id/reset-password`、`/api/students`、`/api/wordbooks` | 学生、人员创建/启停/重置密码、负责人、词库授权和词库管理。 |
| `/api/lessons`、`/api/lessons/:id`、`/api/lessons/:id/finish` | 开课、恢复草稿、提交动作、结课写入。 |
| `/api/students/:id/lessons`、`/api/students/:id/progress`、`/api/lessons/:id/notes` | 上课记录、学习进度和单词笔记。 |
| `/api/lessons/:id/reviews`、`/api/lessons/:id/reviews/rebuild`、`/api/reviews`、`/api/reviews/:id` | 生成与重排抗遗忘计划，读取日程，打开、改期、取消或完成单次复习。 |
| `/api/lessons/:id/feedback`、`/api/students/:id/review-feedback`、`/api/lessons/:id/export` | 查看和保存点评，获取反馈或练习单的导出数据。 |
| `/api/lessons/voice-preview`、`/api/voice/v1` | 预览开课前的发音地址。磁盘模式下，音频接口校验会话及签发地址后返回 MP3。 |
| `/api/platform/*` | 平台登录、工作区开通/停用/删除、工作区管理员增删改密、续费及系统词库发布。 |

## 高风险文件清单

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
| P1 | `apps/server/src/youdao-dictvoice.ts`、`apps/server/web/teaching/audio.ts` | 性能 / 可用性 | 检查受限音频地址、缓存上限、并发、缺词与慢网重试，以及课堂快速连点时的播放顺序。 |

## 运行和检查命令

| 命令 | 用途 |
|---|---|
| `pnpm demo` | 本地临时数据库演示，启动时应用正向迁移并生成工作区和平台登录信息。 |
| `pnpm --filter @wordclass/server dev` | 使用 `DATABASE_URL` 指向的专用本地库运行开发服务。当前入口监听环回地址。 |
| `pnpm --filter @wordclass/server migrate up` | 按顺序把待应用的迁移写入本地库。演练回滚时使用独立测试库。 |
| `pnpm --filter @wordclass/server migrate builtin-wordbook <xlsx>` | 给本地库安装初始总词库。 |
| `pnpm --filter @wordclass/server bootstrap <工作区> <用户名> <姓名> [company\|solo]` | 创建本地工作区和管理员，密码通过 `WC_ADMIN_PASSWORD` 提供。 |
| `pnpm --filter @wordclass/server bootstrap:platform <用户名> <姓名>` | 创建本地平台账号，密码通过 `WC_PLATFORM_PASSWORD` 提供。 |
| `pnpm test`、`pnpm typecheck`、`pnpm lint` | 运行自动化测试、全量类型检查和代码检查。 |
| `pnpm exec tsc -p apps/server/web/tsconfig.json` | 单独检查浏览器端 TypeScript。 |

部署验收关注 [生产配置校验](apps/server/src/local-config.ts) 与 [本地启动入口](apps/server/src/main.ts) 的接线。仓库已有生产 HTTPS、代理令牌和服务数据库角色的配置校验。将这些校验接入启动入口、收紧会话 Cookie 和数据库登录权限仍属于上线准备。

## 当前验证结果

| 检查 | 2026-11-24 结果 |
|---|---|
| 全量类型检查、前端类型检查、lint | 全部通过（0 errors, 0 warnings）。 |
| 全量测试 | 6/6 测试文件、55/55 用例全部通过（含生产代理边界与 Secure Cookie、备份恢复与 RLS 隔离、员工随机临时密码/首次改密/重置/启停、平台管理工作区管理员与删除工作区、健康检查与登录限流、017 迁移升降级）。 |
| 本地浏览器验证 | 已在测试数据上验证正课评价、两类 PNG 反馈、复习已完成回看、1–10 次选择的三个入口，以及真实有道音频首次加载和重复点击。 |
| 目标服务器与会议共享 | 首尔实例的部署上线、外网并发、真实设备的首屏准备时间、会议共享声音和恢复演练待验收（部署手册见 [deploy-runbook.md](docs/deploy-runbook.md)）。 |

## 邀请内测验收顺序

1. **开户与权限。** 用平台账号开一个机构和一个独立老师工作区。用管理员、教务和教师分别检查名单、分配、教学、点评及导出的权限。移交学生和撤销词库后，复查原老师的访问。
2. **课堂与反馈。** 选单元开课并刷新恢复草稿，完成学后检测，保存课程评价和练习单。从结课、历史课程分别生成复习，核对 1 次、默认 5 次和 10 次的日期预览。重排后检查已完成记录，完成复习后回看单词和导出反馈。
3. **会话与数据。** 验证账号停用和重置、工作区停用、续费和到期切换。演练备份恢复，确认恢复后的工作区账号、课堂、复习、点评与授权可用。
4. **目标网络。** 用少量老师同时开课，分别记录冷缓存首屏就绪时间和热缓存点击到出声时间，同时查看首尔实例的公网出口、CPU、内存和磁盘。用实际视频会议软件确认学生端声音。

上线阶段及服务器假设见 [上线计划](PROJECT.md#上线计划)。
