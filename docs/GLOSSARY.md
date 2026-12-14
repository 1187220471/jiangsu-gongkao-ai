# GLOSSARY — 术语与「同名不同义」清单

本项目有多组**同一个词在不同层代表不同事物**的情况。读代码前先看这张表，能省掉大量猜测。
新增代码请遵守「推荐用词」一列。

## 1. 三个业务域

| 域词 | 含义 | 不要混淆于 |
|---|---|---|
| `zhenti` / 真题 | **官方面试**真题库（314 题，三温度答案 + 汇总） | `shenlun`（申论真题），两者是不同的表与页面 |
| `shenlun` / 申论 | **官方申论**真题库（109 题，含给定材料 + 多名师答案） | `paper`（用户上传卷） |
| `paper` / 试卷 | **用户私有**上传的申论卷，规则切分后逐题生成答案 | `shenlun`（公共库） |

## 2. materials 一词二义

这是全项目最容易踩混的一组。

| 出现位置 | 真实含义 | 推荐用词 |
|---|---|---|
| `/api/materials/weekly`、`materialsAi.ts`、`/app/materials`、`WeeklyMaterial`、小程序 `MaterialsView` | **每周时评素材**（每周一抓 3 站时评，AI 提炼论点/金句） | `weeklyMaterial` |
| `ShenlunMaterial`、`ShenlunPaper.materialsText`、`shenlunPaperSplit.ts` 的 materials | **申论题干的给定材料**（给定资料 1/2/3） | `givenMaterial` |

两者除了都叫 materials 之外没有任何关系。

## 3. 数据库模型

| 模型 | 是什么 | 注意 |
|---|---|---|
| `PracticeRecord`（表名 `Record`） | 一次练习闭环记录（题→答→批改→改进版） | 模型名 2026-12-13 由 `Record` 改为 `PracticeRecord`，**物理表名仍是 `Record`**（`@@map`）。改名是为了避开 TS 内置 `Record` 泛型 |
| `ShenlunQuestion` | 官方申论真题 | 公共库，有 `ShenlunMaterial` / `ShenlunTeacherAnswer` |
| `ShenlunPaperQuestion` | 用户上传卷切出来的题 | 私有表，答案只有单条 `answerText`，**没有** `teacherName` 概念 |
| `ShenlunTeacherAnswer` | 官方真题的名师答案（多名师，`answerOrder` 排序） | 与 `ShenlunPaperQuestion.answerText` 不是同一套答案模型 |
| `User.dailyFreeCount` | 免费额度的**内部存储单位**，= 点数 × 2（`quota.ts` 的 `SCALE = 2`） | 不是「次数」，直接改数值会翻倍。对外统一用 `remainingFree`（点数） |
| `User.recentTopics` | 出题去重用的近期主题；**近期政策事实以 `#f:` 前缀混存在同一数组** | 字段名与内容不完全一致，解析时注意前缀 |

## 4. 同名函数（面试 vs 申论）

| 函数名 | 位置 | 域 |
|---|---|---|
| `normalizeQuestionType` | `src/lib/shenlunTypes.ts` | **申论**题型（归纳概括/综合分析/贯彻执行…） |
| `normalizeInterviewType` | `src/data/interviewTypes.ts` | **面试**题型（社会现象/态度观点…7 类） |

2026-12-13 建立 `interviewTypes.ts` 时刻意改名为 `normalizeInterviewType`，就是为了不与申论那个同名函数混用。**不要**再把面试侧函数命名为 `normalizeQuestionType`。

面试题型的唯一真相源是 `src/data/interviewTypes.ts`（`INTERVIEW_TYPES` / `interviewTypeLabel` / `normalizeInterviewType`）。禁止在页面或路由里另建英文↔中文映射表。

## 5. 三套「批改」路由

名字都像批改，但入参与扣点不同：

| 路由 | 批改对象 | 额度 |
|---|---|---|
| `/api/evaluate` | 自由作答（练习页） | 1 点 |
| `/api/zhenti/evaluate` | 官方面试真题（用自带 `finalAnswer` 作参考答案） | 1 点 |
| `/api/shenlun/evaluate` | 官方申论真题（4 维度评分 + 逐句批改） | 1 点（大作文 2 点） |
| `/api/shenlun/papers/[id]/questions/[qid]/answer` | 用户私有卷单题**生成**答案 | 0.5 点 |

## 6. 双端同名文件但不同层次

`daijinli-web/src/lib/` 与 `daijinli-miniapp/src/utils/` 有 5 个同名文件，但只有 3 个是真重复：

| 文件 | Web 侧职责 | 小程序侧职责 | 是否需同步 |
|---|---|---|---|
| `supply.ts` | 服务端学习点经济（Prisma 增删改查、抽卡概率） | API 客户端（调 `/api/supply/*`） | **否**，两个层次 |
| `focus.ts` | 服务端专注会话（防作弊、发点） | API 客户端（调 `/api/focus/*`） | **否**，两个层次 |
| `dailyTask.ts` | 本地每日任务进度 | 同左 | 是 |
| `examCountdown.ts` | 考试倒计时 | 同左 | 是 |
| `theme.ts` | 双主题元数据/稀有度标签/图片 URL | 同左 | 是 |

## 7. 小程序侧的命名漂移

- tabBar 上的「资讯」页，代码里是 `pages/news/`，页内又有「要闻 / 素材」两个子视图——**三层叫法对应同一页**。
- 内容板块因个人主体无资讯类目被 `utils/features.ts` 的 `SHOW_NEWS` / `SHOW_MATERIALS` 关闭，功能未删。看到这两个 false 不代表功能失效。
- `utils/aliyun-nls/` 是阿里云语音的历史残留，Web 端已迁腾讯云 ASR 2.0；小程序 `VoiceInput` 仍 require 该目录。
