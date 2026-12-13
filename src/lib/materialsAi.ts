import { jsonrepair } from 'jsonrepair'
import { CORE_THEMES, SECONDARY_THEMES } from '@/lib/newsThemes'

const THEME_NAMES = [...CORE_THEMES, ...SECONDARY_THEMES].map((t) => t.name)

export interface CuratedArticle {
  topic: string
  title: string
  source: string
  url: string
  publishDate: string
  thesis: string
  subPoints: string[]
  quotes: string[]
  content: string
  analysis: string
}

// HTML 实体解码（新闻站正文常见 &ldquo; &rdquo; 等）
export function decodeHtmlEntities(text: string): string {
  const named: Record<string, string> = {
    '&ldquo;': '“',
    '&rdquo;': '”',
    '&lsquo;': '‘',
    '&rsquo;': '’',
    '&mdash;': '—',
    '&ndash;': '–',
    '&hellip;': '…',
    '&middot;': '·',
    '&copy;': '©',
    '&reg;': '®',
    '&trade;': '™',
    '&nbsp;': ' ',
    '&quot;': '"',
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&times;': '×',
  }
  let out = text
  for (const [k, v] of Object.entries(named)) out = out.split(k).join(v)
  out = out.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  out = out.replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  return out
}

// 通用正文提取：去 script/style → 去标签 → 解码实体 → 拼接长段落（\n 分段）
export function extractBodyText(html: string, maxLen = 6000): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
  const plain = decodeHtmlEntities(cleaned.replace(/<[^>]+>/g, '\n'))
  // 噪声判定：短行做更严格的过滤（导航/来源/作者单位/页面标题等），长行仅通用黑名单
  const META_NOISE =
    /(tel\s*[:：])|负责制作维护|版权所有|ICP备|责任编辑|纠错：|扫码|扫描二维码|copyright|all rights reserved/i
  const SHORT_NOISE_PREFIX =
    /^(来源|发布时间|时间|日期|编辑|作者|审核|监审|责编|浏览量|阅读量|分享|打印|字号|上一篇|下一篇|返回|相关阅读|推荐阅读|热点|专题|更多|首页|登录|注册|搜索|评论|点赞|收藏)\s*[:：]?/
  const SHORT_NOISE_EXTRA = /组织部|宣传部|纪委监委|机关党委|作者单位|通讯员|积分|距下一级|您需要登录/
  const PAGE_TITLE = /_.{2,12}网$/
  const HAS_CN = /[\u4e00-\u9fa5]/
  const seen = new Set<string>()
  const lines = plain
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    // ⚠️ 不能按长度丢弃短行：时评的分论点常是 15~30 字的排比小标题，一旦被丢
    //    AI 就只能自行概括，导致「分论点提取不准」。改为按噪声特征过滤。
    .filter((l) => {
      if (l.length < 12) return false
      if (META_NOISE.test(l)) return false
      if (l.length < 40) {
        if (SHORT_NOISE_PREFIX.test(l)) return false
        if (SHORT_NOISE_EXTRA.test(l)) return false
        if (PAGE_TITLE.test(l)) return false
        if (!HAS_CN.test(l)) return false
      }
      if (seen.has(l)) return false
      seen.add(l)
      return true
    })

  // 导航块清理：部分站点（如南方网）页首有几十条机构导航（「广东省XX网 / 网站 / 官网」），
  // 长度 12~30 字、不含标点，会绕过上面的短行过滤。仅当此类行成片出现（≥5 条）时才
  // 判定为导航并剔除，避免误删正常小标题（如「打造数字政务平台」这类单条标题）。
  const NAV_LIKE = /(网|网站|官网|平台|中心|委员会|集团|厅|局)$/
  const navish = new Set(
    lines.filter((l) => l.length < 40 && !/[。，、；：？！]/.test(l) && NAV_LIKE.test(l))
  )
  if (navish.size >= 5) {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (navish.has(lines[i])) lines.splice(i, 1)
    }
  }

  // 尾部修剪：从结尾向前剔除页脚特征段落（法律顾问声明、联系方式等，最多 5 段防误删）
  const FOOTER_PARA =
    /(律师事务所|法律顾问|特别声明|免责声明|版权声明|违法和不良信息|举报电话|值班电话|联系方式|地址[:：]|邮编[:：]|copyright|all rights reserved|负责制作维护|版权所有|ICP备|责任编辑|作者系|作者单位|作者简介|作者：)/i
  let trimmed = 0
  while (lines.length > 0 && trimmed < 5 && FOOTER_PARA.test(lines[lines.length - 1])) {
    lines.pop()
    trimmed++
  }
  const body: string[] = []
  let total = 0
  for (const l of lines) {
    if (total >= maxLen) break
    const remaining = maxLen - total
    if (l.length <= remaining) {
      body.push(l)
      total += l.length
    } else {
      // 兜底截断：在句子边界（。！？）切断，避免段落戛然而止
      const cut = l.slice(0, remaining)
      const lastStop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'))
      body.push(lastStop > 0 ? cut.slice(0, lastStop + 1) : cut)
      total = maxLen
    }
  }
  return body.join('\n').trim()
}

// ============ AI 提炼 ============

export function sanitizeForJSON(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\n\r\t]/g, ' ')
}

export async function aiCurate(articles: { title: string; source: string; body: string }[], apiKey: string) {
  const articlesText = articles
    .map(
      (a, i) =>
        `【第${i + 1}篇】标题：${sanitizeForJSON(a.title)}（来源：${sanitizeForJSON(a.source)}）\n正文摘录：${sanitizeForJSON(a.body.slice(0, 4000))}`
    )
    .join('\n\n')

  const prompt = `你是资深申论写作素材编辑。以下是${articles.length}篇时评文章（已注明来源），请逐篇提炼写作素材。

对每篇输出：
1. topic：从考情主题清单中选最贴切的一个主题名；确实不属于任何主题时可自拟简短主题名（4-6字）
2. thesis：全文总论点。**原样摘录**原文中最能概括全文立意的中心句，一个字都不改；原文确实没有可作为总论点的原句时才归纳。**尽量不超过 60 字**；中心句更长时，只从中截取最核心的分句（只截取、不换词）
3. subPoints：全文分论点（0-4 个，通常 2-3 个）。**必须先"定位"再"原样摘录"——严禁自己概括、改写、压缩，也不得为追求对仗/简练而增删或替换词语。**
   定位方法：分论点通常是原文中**句式并列、字数相近的一组句子**，常见形态：
   ① 正文各层次的小标题（单独成行，如「用心察民情，在躬身一线中夯实为民根基。」）
   ② 各段段首的排比句／对仗句（如「要…要…要…」「一是…二是…三是…」「既…又…」）
   ③ 各段段尾收束的中心句
   先通读全文，把这类候选句子按出现顺序抓出来，再从中选出构成全文骨架的 2-4 句，逐字照抄（可保留句末标点）。
   **单句不超过 40 字**：超过 40 字的句子一定不是分论点，请改选更短的对仗句，或直接少给几条。
   ⚠️ 严禁改写：原文是「用心察民情，在躬身一线中夯实为民根基」，却输出「俯身下沉走进群众，扎实开展调查研究，摸清真实底数」——这是改写，不是摘录。
   ⚠️ 宁可少给也不充数：活动报道、个人札记、经验通讯等**叙事类文章本就没有并列论点结构**，此时 subPoints 可为空数组，绝不要拿整段段落或叙述句充当分论点。
4. quotes：从原文摘录 2-3 句最值得积累的金句（保持原文，每句不超过 60 字，不与 thesis/subPoints 重复）
5. analysis：80-120字点评——这篇文章的论证结构（如"总-分-总""排比铺陈""正反对比"）、可套用的申论题型或面试场景

考情主题清单：${THEME_NAMES.join('、')}

${articlesText}

输出严格 JSON（不要 markdown 代码块，不要截断）：
{"items":[{"index":1,"topic":"主题名","thesis":"总论点","subPoints":["分论点1","分论点2"],"quotes":["金句1","金句2"],"analysis":"点评"}]}`

  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.3,
      max_tokens: 8000,
    }),
  })

  if (!response.ok) throw new Error(`AI API error: ${response.status}`)

  const data = await response.json()
  const content = data.choices[0].message.content

  let jsonStr = content
  const codeBlock = content.match(/```(?:json)?\n?([\s\S]*?)```/)
  if (codeBlock) jsonStr = codeBlock[1].trim()

  try {
    return JSON.parse(jsonStr)
  } catch {
    try {
      return JSON.parse(jsonrepair(jsonStr))
    } catch {
      const m = content.match(/\{[\s\S]*\}/)
      if (m) return JSON.parse(jsonrepair(m[0]))
      throw new Error('无法解析AI返回的JSON')
    }
  }
}

