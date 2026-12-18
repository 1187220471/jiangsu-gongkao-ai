# 新人接手手册（ONBOARDING）

> 适用对象：第一次接触本项目、但工程能力完整的开发者。
> 基线：`main@a60d9c7`（2026-11-18），核对日期 2026-12-09。
> 目标：读完这一份，能独立启动、定位改动点、避开已知坑，不需要再问「这是干嘛的」。

---

## 0. 先看这三句

1. **这是一个面向江苏省考的单体 Next.js 应用**：网页端与微信小程序共用同一套 API 和同一个数据库，小程序没有独立后端。
2. **产品已上线**：Web（`mianshidati.xyz`）+ 小程序「申面智能小助手」（2026-10-21 过审发布）；上线后最大的一次功能是 2026-11-18 的「上传申论试卷 → 逐题生成参考答案」（2026-12-15 手机复核通过）。
3. **代码不难，难在"同一件事有多个版本"**：题型映射 6 份、扣点单价 8 处、品牌名 6 个、历史记录靠字符串嗅探。改任何东西前，先确认你要改的是"哪一份真源"。

---

## 1. 现状快照

| 项 | 值 |
|---|---|
| 产品名 | 戴锦鲤（Web）/ 申面智能小助手（小程序，备案名） |
| Web 域名 | `mianshidati.xyz`（小程序请求 `www.mianshidati.xyz`） |
| Web 仓库 | `git@github.com:1187220471/jiangsu-gongkao-ai.git` |
| 小程序仓库 | `git@github.com:1187220471/jiangsu-gongkao-ai-miniapp.git` |
| 技术栈 | Next.js 14 App Router + React 18 + TypeScript + Tailwind + Prisma 5 + Neon PostgreSQL |
| AI | DeepSeek `deepseek-chat`（缺 Key 时回落 `qwen-max`），统一入口 `src/lib/ai.ts` |
| 第三方 | 腾讯云 ASR 2.0（语音）、阿里云 OCR（手写识别）、微信登录 |
| 部署 | Vercel（region `sin1`）+ Neon（新加坡），GitHub push 触发自动构建 |
| 代码规模 | Web：`src` + `prisma` 约 2.1 万行 TS/TSX；47 个 API 路由、24 个页面、22 个 Prisma 模型；170 次提交（2026-05-11 起） |
| 小程序 | Taro 4.2.0，5 个主包页 + 6 个分包（共 18 个分包页），AppID `wxc080dddfc5b7cda2` |
| 当前分支状态 | Web `main` 与 `origin/main` 同步、工作区干净；小程序 `main@738cdb3`，仅一个未跟踪的记忆文件 |
| 测试 | `npm test` 78 例（quota / supply / examCountdown / 申论切分 / 主题窗口 / 政策事实 / 角度与取向 / 出题质量门 / 日志 hash / 腾讯云签名 / 消息解析 / 分片合并 / 录音文件识别 / COS / 音频错误），无 E2E |

**先记住一件事**：Web 与小程序是两个完全独立的 Git 仓库，没有代码交叉；它们只在「API 契约 + 数据库」这一层耦合。

---

## 2. 产品是什么

面向江苏省考考生的 AI 训练平台，核心链路是「出题 → 作答（打字或语音/手写）→ AI 批改 → 改进版答案 → 留存记录」。

### 2.1 功能地图

| 模块 | 用户拿到什么 | Web | 小程序 |
|---|---|---|---|
| 面试 AI 训练 | 7 类题型出题 → 参考答案 → 6 维度批改（100 分）+ 改进版答案；自定义题目；套题训练（邀请制） | ✅ | ✅ |
| 语音答题 | 实时麦克风识别 + 录音文件上传（腾讯云 ASR 2.0） | ✅ | ✅ |
| 面试真题复盘 | 205 题（2008–2026，A/B/C 类 + 结构化小组 + 地市单招），AI 三答对比 + 汇总参考答案 + 收藏 + 手写 OCR | ✅ | ✅（列表/详情） |
| 申论真题参考 | 109 题 / 27 卷（2018–2026），给定材料原文 + 多名师答案（匿名化）+ AI 参考答案 + 4 维度批改 + 手写 OCR | ✅ | ✅ |
| 申论试卷上传 | **Web 独有**：PDF（数字版/扫描件）→ 规则切分材料与题目 → 逐题生成参考答案，存为个人私有试卷 | ✅ | ❌ |
| 练习记录 | 历史答题、批改结果、改进版答案；每页 20 条 | ✅ | ✅ |
| 每日政务要闻 | 6 个江苏信源抓取 → AI 按考情主题评分精选 | ✅ | ⛔ 已隐藏 |
| 每周素材积累 | 3 站时评 → AI 提炼总论点/分论点/金句/点评，按周归档 | ✅ | ⛔ 已隐藏 |
| 游戏化 | 补给站抽卡集卡（像素萌宠 / NBA 球星双主题）、学习点、番茄钟专注、每日任务、考试倒计时、分享裂变 | ✅ | ✅ |
| 账号 | 邮箱注册登录（JWT）、邀请码、微信登录、Web↔小程序绑号制 | ✅ | ✅ |

「⛔ 已隐藏」不是没做，是**微信个人主体不开放资讯类目**，被审核拒绝后由 `daijinli-miniapp/src/utils/features.ts` 的 `SHOW_NEWS` / `SHOW_MATERIALS` 开关关闭（tabBar 同步去掉）。代码与页面都还在，主体升级后改两个布尔值即可恢复。

### 2.2 用户与商业化现状

- 免费用户：每日 **5 点**（点数是内部计费单位，见 §5.1）。
- 邀请用户：邀请码激活 `month`（+30 天）/ `year`（+365 天），有效期内不限次数。
- 没有在线支付。变现方式是人工发邀请码，`scripts/generate-invite-codes-neon.js` 直连生产库写入。
- 小程序为个人主体，**不能用 web-view**，外部链接只能"复制链接"；这是多个交互设计的根因。

---

## 3. 系统架构

```
                    ┌──────────────────────────────┐
   浏览器 ─────────▶ │  Vercel: Next.js 14 (sin1)   │
                    │                              │
   微信小程序 ─────▶ │  src/app/**/page.tsx  页面   │
   (Taro, 无后端)    │  src/app/api/**/route.ts API │
                    │  src/lib/*.ts        领域逻辑│
                    └───────┬───────────┬──────────┘
                            │           │
              Prisma ───────┘           └─────── HTTPS
                            │                    │
                    ┌───────▼──────┐   ┌─────────▼─────────────┐
                    │ Neon Postgres│   │ DeepSeek / 腾讯云 ASR │
                    │  22 models   │   │ 阿里云 OCR / 微信登录 │
                    └──────────────┘   └───────────────────────┘
                            ▲
      cron-job.org ─────────┘  /api/cron/fetch-news、/api/cron/fetch-materials
      (每日 19:05 / 每周一 08:00, 带 ?secret=)
```

关键点：

- **没有独立后端服务、没有 ORM 之外的抽象层**。页面与 API 同进程，`src/lib` 是"领域层"，但它就是普通函数集合。
- **AI 调用全部走 `src/lib/ai.ts`**（1183 行，其中约 600 行是提示词）。这是最大的耦合中心，也是改动风险最高的文件。
- **鉴权是自签 JWT**（`src/lib/auth.ts`）：`requireAuth` 解析 `Authorization: Bearer`，返回 `userId`；小程序登录后把同一个 token 存本地。
- **定时任务只有外部 cron-job.org 一个调度源**：Vercel Cron 配置已于 `3d94c2f` 从 `vercel.json` 移除（`CLAUDE.md` 里"Vercel Cron 备跑"是过期描述），目前**没有备跑**。
- **API 路由中涉及时日计算的必须 `export const dynamic = 'force-dynamic'`**，否则边缘缓存会把「今天」冻住（要闻模块踩过）。

---

## 4. 数据模型（22 个）

`prisma/schema.prisma`，按用途分六组：

| 组 | 模型 | 说明 |
|---|---|---|
| 用户与权限 | `User`、`InvitationCode`、`BindToken` | `dailyFreeCount` 存的是"半点"；`accessLevel`/`accessExpire` 是邀请权限 |
| 练习 | `Record` | **一张表装三种来源**：面试练习、真题批改、申论批改，靠字符串前缀区分（见 §5.3） |
| 面试真题 | `ZhentiQuestion`、`ZhentiBookmark` | 题干、三份 AI 答案、汇总答案、图片题支持 |
| 申论 | `ShenlunQuestion`、`ShenlunMaterial`、`ShenlunTeacherAnswer`、`ShenlunBookmark`、`ShenlunPaper`、`ShenlunPaperQuestion` | 题 → 材料一对多；答案按 `teacherName` 多行；`AI参考答案` 也是一个 teacherName。后两个是用户私有试卷，**必须按 userId 隔离** |
| 内容 | `DailyNews`、`WeeklyMaterial`、`CronExecutionLog` | `WeeklyMaterial.articles` 是 JSON **字符串**（不是 JSON 字段），读写都要 parse/stringify |
| 游戏化 | `UserPoints`、`PointsLog`、`SupplyItem`、`UserCollection`、`ShareReward`、`FocusSession` | 学习点账本；抽卡；分享 72h token；专注会话（服务端校验时长，容差 5s） |
| 反馈 | `Feedback` | 用户反馈 |

⚠️ **迁移不完整**：22 个模型里只有 13 张表有 migration，`prisma migrate deploy` 会得到一个半成品库。**建表统一用 `prisma db push`**（见 §7.3），不要试图用 migrate 重建环境。

---

## 5. 改代码前必须懂的 8 个机制

### 5.1 点数制（`src/lib/quota.ts`）

- 内部存储 `SCALE = 2`：**0.5 点 = 1 个存储单位**。`dailyFreeCount` 字段名像"次数"，实际存的是"存储单位"，默认 10（= 5 点）。
- 单价散落在 8 个路由里，没有常量表：

| 动作 | 点数 |
|---|---|
| 出题（`questions/generate`） | 0.5 |
| 生成参考答案（`answers/generate`） | 1 |
| 面试批改（`evaluate`） | 1 |
| 真题批改（`zhenti/evaluate`） | 1 |
| 申论批改（`shenlun/evaluate`） | 1，大作文 2 |
| 申论试卷单题答案 | 0.5 |

- 邀请用户在有效期内 `checkQuota` 直接放行、`deductQuota` 不扣。
- **失败必须退点**：5 个"先扣费后调 AI"的路由在超时/5xx/空返回时调 `refundQuota`（`answers`、`evaluate`、`zhenti/evaluate`、`shenlun/evaluate`、`shenlun/papers/.../answer`）。新增 AI 路由请照抄这个模式，否则一次 504 就是用户白扣 2 点。
- `CLAUDE.md` 里「出题不扣」是过期描述，**以代码为准**（出题扣 0.5）。

### 5.2 改进版答案的五档自适应（`ai.ts`）

批改结果里除了分数和点评，还有 `improveStrategy` + `improvedAnswer`。改动幅度按用户原答案水平分五档：

| 档位 | 策略 | 允许的改动 |
|---|---|---|
| 优秀 | 精修 | 只改语句 |
| 良好 | 补实 | 框架分点不变，补依据 |
| 中等 | 补正 | 补遗漏、修个别归类，分点 ±1 |
| 较差 | 重整 | 可调分类与顺序，分点 ±2 |
| 很差 | 重建 | 全面重构，但必须以用户已有内容为基础 |

硬约束：任何档位都**不得与用户原答案完全相同**；策略以 `【改进策略】<档位>：说明` 内嵌为改进版首行，Web 与小程序共 13 处渲染依赖这个格式。申论生成改进版时**不传参考答案**（传了模型会照抄）。面试口头化：禁用数字编号，只用「首先/其次/最后」。

### 5.3 `Record` 表的三来源嗅探

没有 `source` 字段。判断一条记录属于哪条业务线，靠字符串：

- `questionType` 以 `shenlun-` 开头 → 申论
- `question` 以 `[真题#` 开头 → 面试真题
- 其余 → 面试练习

改任何一种编码格式，都会让历史页静默归类错误，且没有编译期约束。**动这里要同时改读和写两侧**。

### 5.4 申论试卷链路（`/shenlun/upload` → `/shenlun/mine`）

这是全仓最绕的一条链路，三件事必须一起理解：

1. **不做 AI 结构化解析**：材料按「作答要求」分界切，题目用正则切（题号、题型、分值、字数），零大模型参与，所以切分规则很脆（`shenlunPaperSplit.ts`，有 148 行单测）。
2. **「全生成」是前端串行逐题请求**，不是后端批处理。原因：Vercel Hobby 单请求 60s 上限，一套 4 题一次性生成必超时。后端另有并发闸（2 分钟内同题不重复生成）。
3. **改题干会清空该题已有答案**并把状态置回 `pending`——这是有意的（答案与题干必须对应）。

金额：上传/切分/保存 0 点，**每题 0.5 点**，失败退点；二次请求命中缓存 `cost: 0`。

### 5.5 每日要闻：日期是红线

- 发布日期**必须**由 URL 或新华报业网 ObjectId 解析（`dateFromUrl()`）。**严禁"解析不到就兜底为今天"**——历史事故导致 53% 的新闻日期被伪造成抓取当天。
- 必须做 **近 3 天时效过滤**，否则各站首页的旧文会混进当日要闻。
- 各站抓取正则必须收紧到"真实文章 URL 形态"；过宽会把栏目页/导航当新闻（曾出现 15 条全是栏目链接）。
- 评分权重：考情相关度 40%（按 `src/lib/newsThemes.ts` 清单加分）+ 政策 25% + 时效 20% + 密度 15%。

### 5.6 每周素材：正文清洗不能按长度丢行

时评的分论点常常是 15–30 字的排比小标题，曾因 `.filter(l => l.length >= 40)` 被当噪声删掉，导致分论点提取全错。清洗按**噪声特征**过滤（页首导航用"同类行 ≥5 条"成片识别），不按长度。`thesis`/`subPoints` 一律**原文摘录**，不得概括改写。改了代码不会修历史数据，需按 URL 重抓回填。

#### 数据源与历史补录（2026-12-13 补录实测）

| 模块 | 主数据源 | 翻页 | 关键点 |
|---|---|---|---|
| 每日要闻 | 新华报业搜索接口 `www.xhby.net/search/byw/story.json`（`keyword=江苏&orderKey=d&searchType=0`） | `pageNo` 递增，按 `publishTime+8h` 归日 | 日期来自 ObjectId/URL，不得兜底为今天 |
| 每周素材 | 共产党员网 `tougao.12371.cn/tuijian.php?&page=N`（另有甘肃网、南方网） | 列表自带 `fabu_time` | 每篇正文 ≥200 字才有效；来源需标注站点 |

补录脚本在 `scripts/`（**已被 gitignore，不得被构建依赖**）：`backfill-news.ts`、`backfill-materials.ts`，均支持 `--dry` / `--write`，按日期/周跳过已有数据，可重复执行。两者复用 `src/lib/newsAi.ts`（`aiFilter`）与 `src/lib/materialsAi.ts`（`aiCurate`），与线上抓取同一套逻辑。

> 写入走 **Neon HTTPS 驱动**（`@neondatabase/serverless`）：本机 5432 被网络阻断时 Prisma 会 `P1001`/`ECONNRESET`，补录脚本因此绕开 Prisma。

### 5.7 双端同构逻辑只有 3 份副本（+1 份题型数据）

只有 3 个工具函数在 Web 与小程序各有一份**同构实现**，改一端必须同步另一端：

`dailyTask`（每日任务）、`examCountdown`（倒计时）、`theme`（双主题元数据）

Web 在 `src/lib/`，小程序在 `src/utils/`。不同步 = 双端行为漂移。

⚠️ `supply` / `focus` 两端虽然同名，但**不是副本**：Web 侧是服务端 Prisma 业务逻辑（`supply.ts` 410 行、`focus.ts` 199 行），小程序侧只是调 `/api/supply/*`、`/api/focus/*` 的 API 客户端（131 行、63 行）。试图让它们「保持一致」反而会破坏分层。

2026-12-13 起，**面试题型清单**是第 4 份需要双端同构的数据：Web 在 `src/data/interviewTypes.ts`，小程序在 `src/utils/interviewTypes.ts`。新增或改名题型必须两端同时改，且不得再在页面/路由里另建英中映射表。


### 5.8 出题链路与政策事实库（2026-12-09）

出题不是“让模型自由命题”，而是三段式：

1. 代码从 254 条主题池选 1 个主题（`src/data/questionTopics.json`，按题型窗口去重）；
2. `src/lib/policyFacts.ts` 按主题检索事实：标签命中 + 字面相似度，**候选跨城返回，出题时只锁定一座城市取 1–2 条**；
3. 事实块注入 prompt，模型只负责把事实变成场景与矛盾。

- 主题池 254 条：外置 JSON，字段 `type/domain/tags/factQuery/status`；`factQuery` 决定检索用什么词，改主题不用改代码。
- 语料 474 条：`src/data/policyFacts.json`（省 28 / 市 161）+ `src/data/nationalFacts.json`（285 条 2025–2026 国家级时政，带 `date/doc`），每条含 `quote`、`section`、`tags`。
- **层级规则**：市级可直接使用来源城市真实名称，也可写“某市”；省级写“我省/江苏”，国家级写“我国/某地”；不得跨层或张冠李戴。
- **优先级**：态度观点优先国家级时政；其他题型按城市 → 省级 → 国家级回落。
- **去重**：主题窗口按题型自适应（池子 40%，5–25）；近期事实以 `#f:<id>` 前缀存在 `User.recentTopics`，最近 15 条排除。
- **开关**：`POLICY_FACTS_MODE=off/random/deterministic`，默认 `random`。
- **P5 数据闭环**：每次出题写 `GenerationLog`（题型/主题/问法/角度/取向/事实/字数/延迟/重试/成功），不存题干全文；批改时用题干 hash 把最近的同题生成标记为完成。日志写入是**非阻塞**的，表未建或库不可达时自动跳过，不影响出题。报表：`npm run p5:report -- --days=7`。
- **出题质量门**：题干不足 180 字（进阶 220）自动重试一次；真实城市/园区名统一脱敏为“某市/某园区”（保留“南京大学”这类专名）；人际关系只留“你怎么办”，出现“怎么看”会被改写或补问。
- **问法、角度与取向**：`askMode` 为 random/basic/advanced；社会/态度/组织进阶约 30%，其余约 10%。`stance` 为 random/positive/problem；社会/态度/组织**正向 65%/问题 35%**，其余题型全问题导向。正向题只给政策背景、做法、数据与成效，不设负面情节；问题题要真矛盾。基础锁定“综合”，进阶从 11 个角度中选一个，角度要改题干信息重心。**不考追问，已撤掉材料/追问形态。**
- 自我认知、人际关系不注入事实。

---

## 6. 代码地图：按任务找文件

| 你要做的事 | 从这里开始 |
|---|---|
| 改 AI 提示词 / 加题型 / 调评分 | `src/lib/ai.ts`（先读 §5.2，别顺手改措辞） |
| 改出题事实检索 / 注入 | `src/lib/policyFacts.ts` + `ai.ts` 的 `generateQuestion`；数据 `src/data/policyFacts.json` + `src/data/nationalFacts.json` |
| 加/改主题 | `src/data/questionTopics.json`（type/domain/tags/factQuery），不用改 `ai.ts` |
| 看 P5 指标 | `npm run p5:report -- --days=7`；日志 `GenerationLog`，关联用题干 hash |
| 加一个页面 | `src/app/<name>/page.tsx`；客户端组件用 `'use client'` |
| 加一个 API | `src/app/api/<name>/route.ts`；照抄 `answers/generate` 的鉴权+扣点+退点三段式 |
| 改额度/定价 | `src/lib/quota.ts` + §5.1 的 8 个调用点 |
| 面试真题 | `src/app/zhenti/`、`src/app/api/zhenti/` |
| 申论真题 | `src/app/shenlun/`、`src/app/api/shenlun/`（列表/详情/批改/OCR） |
| 申论试卷上传 | `src/app/shenlun/{upload,mine}`、`src/lib/{pdf,shenlunPaperSplit,shenlunTypes}.ts` |
| 要闻 / 素材 | `src/app/api/cron/fetch-{news,materials}/route.ts` + `src/lib/newsThemes.ts` |
| 补给站 / 专注 | `src/lib/{supply,focus}.ts` + `src/app/api/{supply,focus}/` |
| 数据库模型 | `prisma/schema.prisma`；种子 `prisma/seed*.ts` |
| 小程序页面 | `daijinli-miniapp/src/pages/`（主包）、`src/subpkg-*/pages/`（分包） |
| 小程序请求封装 | `src/utils/request.ts`（注意：目前有 21 处硬编码域名，见 §10） |

**代码热点**（改动前预留时间）：`ai.ts` 1183 行、`zhenti/[id]/page.tsx` 782 行、`shenlun/[id]/page.tsx` 642 行（与前者 77% 重复）、`cron/fetch-materials` 494 行、`cron/fetch-news` 478 行。

---

## 7. 本地跑起来

### 7.1 前置

- Node 20+（当前机器 v22 亦可）、npm
- 一个 Neon 连接串（**不要用生产库做写操作**，见 §7.4）
- DeepSeek API Key（没有就调不通任何 AI 功能）

### 7.2 启动

```bash
cd daijinli-web
npm install
cp .env.example .env   # 然后手工补全，见下方清单
npm run dev
```

`.env` 至少需要：

```
DATABASE_URL=postgresql://...        # .env.example 里竟然没有这一项
JWT_SECRET=...
DEEPSEEK_API_KEY=...
DEEPSEEK_BASE_URL=https://api.deepseek.com
CRON_SECRET=...                       # 不配则三个 cron 路由一律 503（fail-closed）
ALIYUN_ACCESS_KEY_ID=...              # 仅 OCR 需要
ALIYUN_ACCESS_KEY_SECRET=...
TENCENT_ASR_APPID=...                  # 语音 ASR 2.0
TENCENT_ASR_SECRET_ID=...
TENCENT_ASR_SECRET_KEY=...
TENCENT_ASR_ENGINE_MODEL_TYPE=16k_zh          # 免费额度；换 16k_zh_en_2.0 则按量计费
TENCENT_COS_BUCKET=...                         # 录音直传桶，私有读写
TENCENT_COS_REGION=ap-nanjing
WECHAT_APPID=...                      # 仅小程序登录需要
WECHAT_SECRET=...
```

### 7.3 数据库

```bash
npx prisma generate
npx prisma db push        # 建表，唯一可用方式
npx prisma studio         # 看数据
npm run db:seed           # 补给站 16 萌宠 + 12 张 NBA 卡（幂等）
```

⚠️ **本机已知坑**：若 `DATABASE_URL` 带 `channel_binding=require`，`prisma db push` 会报 P1001（Prisma 5.22 schema engine 不兼容），但**运行时查询完全正常**。临时去掉该参数执行即可，不要改 `.env`。

```bash
DB_URL=$(node -e "const fs=require('fs');const m=fs.readFileSync('.env','utf8').match(/^DATABASE_URL=(.*)$/m);const u=new URL(m[1].trim().replace(/^[\"']|[\"']$/g,''));u.searchParams.delete('channel_binding');process.stdout.write(u.toString())")
DATABASE_URL="$DB_URL" npx prisma db push
```

### 7.4 四个会浪费你半天的坑

| 坑 | 现象 | 处理 |
|---|---|---|
| **本地 `.env` 直连生产库** | 你随手删的数据就是真实用户数据 | 建 Neon branch 或用独立库；至少先只读 |
| `NODE_OPTIONS` 注入的 fs shim | `npm run dev/build` 被拦（`CODEBUDDY_BROKER_DENY`），`.next` 删不掉 | 命令前加 `NODE_OPTIONS=` 清空注入 |
| `scripts/` 被 `.gitignore` 排除 | 文档让你跑 `scripts/xxx.ts`，但仓库里没有；构建若引用它会 `MODULE_NOT_FOUND`（2026-11-18 真实事故） | 构建流程不得依赖 `scripts/`；需要的脚本手工放 `prisma/` 或临时目录 |
| 境外服务链路抖动 | GitHub/Vercel/Neon 同时不可达，或 TCP 通但查询 0.8–3s | 先分层诊断（DNS→国内站点→ping IP）；用手机热点绕过；长任务要有进度输出 |

测试与构建：

```bash
npm test          # 36 例单测
npm run build     # prisma generate && next build（不含 db push）
```

---

## 8. 部署与运维

| 项 | 配置 |
|---|---|
| Web | Vercel 项目，`main` push 自动构建；`regions: ["sin1"]` |
| 数据库 | Neon PostgreSQL，新加坡；schema 变更**只在本地** `db push`，Vercel 构建不碰库 |
| 要闻调度 | cron-job.org 每日 19:05（北京时间）→ `/api/cron/fetch-news?secret=...`。**没有备跑**（Vercel Cron 配置已移除） |
| 素材调度 | cron-job.org 每周一 08:00 → `/api/cron/fetch-materials?secret=...`。同样没有备跑 |
| 巡检 | `/api/cron/check-news` 只读检查昨日数据，缺失返回 503。**2026-12-16 起 cron-job.org 每日调用**（19:05 主抓取之后），非 2xx 触发失败通知 |
| 小程序 | 微信开发者工具 → 上传 → 公众平台提审；AppID `wxc080dddfc5b7cda2` |

三个 cron 路由自 2026-11-18 起校验 `CRON_SECRET`（`src/lib/cronAuth.ts`，常量时间比较）。未配置该环境变量时 **fail-closed 返回 503**。改密钥需同时更新 Vercel 环境变量与 cron-job.org 的 URL。

**运维待确认项**（交接时必须当面核一遍）：

1. Vercel 环境变量里的阿里云 AccessKey 是否已换成 2026-11-18 重建的那把新密钥 —— 已确认：2026-12-15 手机复核，扫描件 OCR 正常。
2. cron-job.org 两个任务的 URL 是否都带 `?secret=`，当日执行是否 200 —— `fetch-news` 2026-12-13 已验 200；`fetch-materials` 已于 2026-12-16 晚重设 URL 并执行成功（此前 11-23 起 401，原因是 URL 缺 secret，无日志）；该任务每周一 08:00 定时触发，**下一次定时验证为 2026-12-21**。
3. `check-news` 的 503 告警是否真的有人收 —— 已在 cron-job.org 配置调度，失败通知收件人为项目所有者。
4. **cron 路由没有 `maxDuration`**（`fetch-news` 478 行、`fetch-materials` 494 行，都要做 AI 筛选），Vercel 默认超时可能导致执行被截断；cron-job.org 侧已出现过 Timeout 告警（2026-12-17 `fetch-news` 被 30s 切断，服务端 28.5s 已成功入库）。可选方案：加 `maxDuration = 60`，或拆成「抓取入库 → 异步 AI 筛选」两步。**2026-12-18 方案1 已上线**：要闻简介由 100-150 压到 70-90 字以减少 AI 输出（提交 `936d8e5`），当日手动触发 16.0s（但候选仅 9 条，非严格对照），**12-19 19:05 定时复验**；仍越线则叠方案2（拆两段 / 减条数）。

---

## 9. 进度：走到哪一步了

### 9.1 四个阶段（按提交占比）

| 阶段 | 时间 | 占比 | 干了什么 |
|---|---|---|---|
| 起步 | 2026-05-11 | — | 一次提交 30+ 文件，Docker + SQLite；同日转向 Vercel + Neon |
| 产品化爆发 | 2026-05 ~ 06-07 | **84%** | 邀请码、要闻、套题、语音（讯飞→阿里云→腾讯云）、真题、额度制 |
| 游戏化 + 双端 | 2026-07-20 ~ 08-21 | 5% | 补给站、专注、像素风、分享裂变；一次 `+2844` 行把 6 个功能迁到 Web |
| 内容质量 | 2026-09-25 ~ 11-18 | 5% | 每周素材、要闻日期修复、五档改进版、PDF 试卷上传 |

**判断**：两次"大爆炸"（`c0edf9f`、`81937df`）都是一次性搬整套功能，没有配套分层与测试——这是当前重复度的根源，不是某个人偷懒。

### 9.2 2026-09 ~ 12 月主要变更

| 日期 | 内容 | 提交 |
|---|---|---|
| 09-25 | 每周素材模块上线（3 站时评 + AI 提炼） | `1bd9480` 等 |
| 10-07 | 2026 江苏申论 A/B/C 三卷补录（题库达 109 题）；补 Web 练习记录入口 | `df51668`、`c571edd` |
| 10-09 | 改进版答案三档 → **五档自适应** + 五条质量目标；素材分论点提取修复 | `2ab0623`、`c4e50f2` |
| 10-12 | 要闻「日期伪造 + 旧闻混入」修复（86 条实测准确率 100%） | `898ac09` |
| 11-18 上午 | **上传申论试卷 → 规则切分 → 逐题生成参考答案**（+3591 行，6 API + 3 页面 + 2 私有表） | `81937df`、`0c2f847` |
| 11-18 下午 | 代码审查 + 4 项 P0：cron 鉴权、AI 路由 `maxDuration` + 退点、`Record` 索引与分页、删除含 `.env` 的 zip | `abf62f5`..`a60d9c7` |
| 12-09 | 面试出题接入政策事实库：189 条事实 + 检索注入 + 出题去重（P0/P1，后扩至 474） | 本地 |
| 12-10 | P2 主题池 254；P3 国家时政 285（总 474）；P4 问法/角度/正向 65% + 质量门；P5 生成日志 + 周报 + 薄弱题型 | 本地 |
| 12-11 | 语音答题由阿里云 NLS 实时流式 → **腾讯云 ASR 2.0**：录音文件识别 + COS 预签名直传（≤512MB）；分片文字重复改为前缀差量 | `b7e1ff8`、`3541ce2` |
| 12-13 | 排查并修复 **cron 401 致要闻断供 25 天**（cron-job.org URL 缺 `secret`）；补录要闻 25 天 + 素材 6 周 | `2dbf3cd`、`49295b2` |
| 12-13 | `aiFilter`/`aiCurate` 抽到 `src/lib/newsAi.ts`、`materialsAi.ts`，供补录脚本复用 | 同上 |

### 9.3 当前状态（一句话）

**功能面已经饱和，处于「稳定运行 + 局部还债」阶段**。没有半成品功能挂在线上；未完成的是工程性改造（P1）和几项需要人工确认的运维配置。

### 9.4 待办（按优先级）

| 优先级 | 事项 | 说明 |
|---|---|---|
| P0（人工确认） | cron 鉴权后的调度验证 | `fetch-news` 12-13 恢复 200；12-17 被 cron-job.org 30s 切断（服务端 28.5s 已成功入库）→ 12-18 方案1 上线（简介压到 70-90 字），**12-19 19:05 复验耗时**。`fetch-materials` 12-16 晚重设 URL 并执行成功，**每周一 08:00 定时首跑待 12-21 验证** |
| P0 | 给两个 cron 路由补 `maxDuration` 或拆两段 | 没有备跑也没有超时兜底，抓取失败就是当天没要闻；方案1 已于 2026-12-18 上线，仍越线则叠方案2（拆两段 / 减条数）或补 `maxDuration = 60` |
| P1 | 恢复一路备跑 | cron-job.org 单点；`check-news` 告警已于 2026-12-16 接入，失败能发现但仍无备跑 |
| P1 | 抽 `src/lib/questionTypes.ts` 单一真源 | 消除 6 份题型副本导致的"新增题型静默回落" |
| P1 | 抽 `src/lib/constants.ts` | `SCALE`、8 处单价、各处 8000/5000/30000 字数上限 |
| P1 | `Record` 增 `source` + `sourceId` | 废弃字符串前缀嗅探 |
| P1 | 申论/真题抽公共层 | 预计 -700~900 行；风险最高，放最后 |
| P1 | `scripts/` 拆 `tools/`（入库）+ `scripts/local/`（忽略） | 杜绝构建事故复发 |
| P2 | 清死代码 | `/api/custom-answer`、`answerQuestion()`、`User.coins`、`Feedback.isRead`、`ShenlunQuestion.referenceAnswer`、`output:'standalone'`、`swcMinify`、`@types/uuid`。⚠️ **`@neondatabase/serverless` 不在此列**——`scripts/backfill-*.ts` 依赖它绕开本机 5432 阻断 |
| P2 | `.env.example` 补齐 | 缺 `DATABASE_URL`、`CRON_SECRET`、三个 `ALIYUN_*` |
| P2 | 小程序统一 `request()` | 消除 21 处硬编码域名 |
| 待决策 | `JWT_SECRET` 是否轮换 | 历史 `.env` 确实进过 git，但 `User.id` 是 uuid v4、无接口泄露他人 id，暂判无可利用前提；仓库若转公开或出现异常登录须重开此决策 |

### 9.5 已知风险（按严重度）

| 风险 | 现状 | 建议 |
|---|---|---|
| **定时任务单点** | 只有 cron-job.org；Vercel Cron 已移除；`check-news` 告警已接入（2026-12-16） | 恢复备跑（失败后已有告警，可发现但不会自动补） |
| 历史 `.env` 进过 git（初始提交 → `1602eb9` 才移除） | DeepSeek 密钥已轮换；JWT 未轮换；DashScope 已删 | 仓库若为 public，必须评估 `git filter-repo` |
| 本地开发直连生产库 | 当前 `.env` 就是生产连接串 | 新接手人第一件事：换独立库 |
| 无 E2E、无 CI | 只有 36 例单测，构建靠人肉 | 至少给申论切分、额度、要闻日期加回归 |
| 关键"本机事实"只写在个人记忆里 | `NODE_OPTIONS`、`channel_binding`、Vercel 60s、SSH、OCR 4MB | 本文档已收录主要项；新增坑请补到这里 |
| 品牌名 6 个 | 戴锦鲤 / 独行侠波铁 / 江苏公考AI / 申面智能小助手 / js-gongkao-web / mianshidati | 对外统一用前两个；代码包名不用改 |

---

## 10. 认知陷阱：看着像 bug，其实是这样

| 现象 | 真相 |
|---|---|
| `dailyFreeCount` 叫"次数" | 存的是半点单位，5 点 = 10 |
| `TYPE_ALIASES` 里的 `comprehensive`/`planning`/`simulation`/`material` | 兼容已发布的 1.0.2 小程序客户端，**外部契约，不能删** |
| `LEGACY_TYPE_MAP` 里的「观点分析 / 词句理解」 | 兼容库里旧题型字符串，删前先查库 |
| `ShenlunQuestion.referenceAnswer` 永远是 null | 真答案在 `ShenlunTeacherAnswer` 里 `teacherName='AI参考答案'` |
| `public/pdf.worker.min.mjs` 1.4MB | PDF 解析运行时依赖，删了上传功能直接坏 |
| 录音上传走 COS 直传 | 浏览器 PUT 到 COS，不经过 Vercel；单文件 ≤512MB。COS 未配置时 ≤4MB 回落服务端直传 |
| COS 上传报 CORS/403 | 桶 CORS 必须允许来源的 PUT，Allow-Headers 配 `*`，Expose-Headers 配 `ETag` |
| 申论答案生成要串行 | 绕 Vercel 60s 硬上限，不是设计缺陷 |
| 素材 `articles` 类型是 String | 历史设计，读写都要 `JSON.parse` / `stringify` |
| `prisma/migrations/baseline` 只有 13 张表 | SQLite→Postgres 的起点快照，不是完整迁移链；不要删，也不要依赖 |
| 腾讯云 ASR 报 `4004`/`4003` | 资源包耗尽或服务未开通；控制台购买资源包/开通 ASR，或临时切浏览器引擎 |
| 腾讯云 ASR 报 `4002 密钥不存在` | SecretId/SecretKey 填错或被禁用；到 CAM 控制台核对，注意前后空格 |
| 大模型2.0 引擎无免费额度 | 免费只有通用引擎（实时 5 小时/月、文件 10 小时/月）；试用期用 `16k_zh` |
| m4a 上传报 `EncodingError` | 只有 AAC 编码的 m4a 能解码；ALAC/AMR 需转成 AAC/mp3/wav |
| ASR 2.0 有返回但文本为空 | 普通模式文本在 `result.voice_text_str`，不在 `sentences`；用 `parseTencentAsrMessage` 统一解析 |
| 语音答题文字重复 | V2 同一分片内 `voice_text_str` 是累计值，跨分片会重置；必须用 `mergeTencentAsrSlice`，不能对整段做最长公共后缀 |
| 识别完成后弹“连接错误” | `final=1` 后服务端正常关闭也会触发 onerror；用 `finalReceivedRef` 抑制 |
| `User.recentTopics` 里混着 `#f:` 开头的事实 ID | 出题去重的零迁移方案；读时按前缀拆分，不要当成主题 |
| 同一主题每次候选事实可能不同 | 出题是 top 候选随机 1–2 条 + 近期排除，不是确定性映射 |
| 主题池不在 `ai.ts` 里 | 2026-12-09 已外置到 `src/data/questionTopics.json`；`ai.ts` 只加载，不再硬编码主题 |
| 国家级时政的引文有空格差异 | 抽取时已归一化中文之间空格，语义未改；引用到题干前先核对原 PDF |

---

## 11. 接手第一周

**第 1 天：只读，不写**

1. 读本文档 + `CLAUDE.md` + `docs/code-review-2026-11-18.md`（后者是"历史包袱地图"，比代码更能解释现状）。
2. 跑起来，走通一条主链路：注册 → 面试出题 → 生成答案 → 作答 → 批改 → 看记录。
3. 打开 `prisma/schema.prisma` 对照 §4，把 22 个模型和页面对上号。

**第 2 天：验证运维面**

1. 确认三个 cron 的鉴权与调度状态（§8）。
2. 在 Neon 控制台看一遍数据量与写入时间，确认没有异常堆积。
3. 用手机热点复核线上可用性（本机到境外链路经常抖，502/超时不一定代表服务挂了）。

**第 1 周：做一件低风险、可验证的改动**

推荐顺序：`.env.example` 补齐 → 删 P2 死代码 → 抽 `questionTypes.ts` 单一真源。
不要一上来碰 `ai.ts`、`VoiceInput`、`AudioUploader`、申论/真题详情页——这四处是"26 次提交调出来的"或"600 行提示词"，改动风险远大于收益。

**永远不要做的事**

- 不要提交 `.env`。
- 不要给构建脚本加 `prisma db push`（Vercel 构建环境连不上 Neon）。
- 不要按长度过滤正文行（素材模块的教训）。
- 不要在日期解析失败时兜底成"今天"（要闻模块的教训）。
- 不要在 cron 路由去掉 `CRON_SECRET` 校验。

---

## 12. 名词对照

| 说法 | 指什么 |
|---|---|
| 戴锦鲤 | Web 端产品名（对外品牌） |
| 申面智能小助手 | 微信小程序备案名与线上名称 |
| 独行侠波铁 | AI 考官人设名（提示词里的"资深考官"） |
| 真题复盘 | 面试真题模块（`/zhenti`） |
| 申论真题参考 | 申论题库模块（`/shenlun`） |
| 申论试卷 | 用户自己上传的 PDF，私有数据（`/shenlun/mine`） |
| 补给站 | 抽卡集卡 + 学习点（`/supply`） |
| 专注台 | 番茄钟（`/focus`） |
| 内容板块 | 要闻 + 素材，小程序端因类目限制隐藏 |
| 改进版答案 | 批改结果里按用户原答案重写的版本（五档） |
