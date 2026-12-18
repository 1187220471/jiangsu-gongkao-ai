import { jsonrepair } from 'jsonrepair'
import { formatThemesForPrompt } from '@/lib/newsThemes'

// ============ AI 过滤 ============

export function sanitizeForJSON(text: string): string {
  // 移除或转义可能破坏JSON格式的特殊字符
  return text
    .replace(/\\/g, '\\')   // 转义反斜杠
    .replace(/"/g, '\\"')   // 转义双引号
    .replace(/\n/g, ' ')     // 换行符转空格
    .replace(/\r/g, ' ')     // 回车符转空格
    .replace(/\t/g, ' ')     // 制表符转空格
}

export async function aiFilter(newsItems: any[], apiKey: string) {
  // 清理新闻标题，防止特殊字符破坏prompt中的JSON结构
  const cleanedItems = newsItems.map(n => ({
    ...n,
    title: sanitizeForJSON(n.title),
  }))

  const prompt = `你是一位资深公考备考资料编辑，负责从以下江苏地区新闻中筛选出对公务员申论写作和结构化面试最有参考价值的新闻，并精选出今日最重要的消息。

筛选标准：
1. 江苏考情相关度（权重40%）：以下主题清单提炼自近5年江苏省考申论与面试真题，命中清单主题的新闻优先：
${formatThemesForPrompt()}
2. 政策重要性（权重25%）
3. 时效性（权重20%）
4. 信息密度（权重15%）

分值调整：
- 标题命中【核心考点】关键词：基础分 +2
- 标题命中【重要考点】关键词：基础分 +1
- 纯人事任免：基础分 -3
- 征地批复等纯行政事务：基础分 -1

注意：主题清单是加分指引而非硬过滤，未命中清单但确有申论/面试参考价值的政策类新闻（如全国性改革试点、新兴领域治理动态），仍应正常评分。

排除项：娱乐八卦、体育赛事、纯商业广告、社会猎奇、天气预报、重复报道、纯会议报道无实质内容

对每条新闻给出评分（1-10分），保留评分≥6分的新闻作为初筛结果。

从初筛结果中，精选8-12条作为"今日要闻"。要求：
- 兼顾主题多样性：尽量覆盖不同主题域（如基层治理/乡村振兴/民生/经济科技/文化等），避免同类话题扎堆
- 优先选有具体数据的新闻

对每条"今日要闻"撰写70-90字简介（控制篇幅，不要写到100字以上），要求：概括核心内容、点明申论/面试关联话题、包含具体数据、语言简洁无空话、可适当展开分析价值。

## 输出格式（严格返回JSON，不要markdown）

返回以下JSON格式（不要加markdown代码块标记，确保JSON完整不截断）：
{
  "allNews": [
    {
      "title": "新闻标题",
      "date": "原样回填输入的日期（形如 2026-10-12，或「日期未知」）",
      "source": "来源网站",
      "score": 7.5,
      "url": "新闻链接"
    }
  ],
  "topNews": [
    {
      "topic": "主题分类（从考情主题中选：基层治理/乡村振兴/政务服务/民生保障/执法法治/科技数字化/文化建设/新业态治理/安全应急/生态环保/区域协调/经济发展等）",
      "title": "新闻标题",
      "date": "原样回填输入的日期（形如 2026-10-12，或「日期未知」）",
      "source": "来源网站",
      "score": 9.5,
      "intro": "70-90字简介",
      "url": "新闻链接"
    }
  ]
}

注意：
1. allNews 包含所有评分≥6分的初筛新闻，按分数从高到低排序
2. topNews 从 allNews 中精选8-12条，每条必须附带70-90字简介（严格控制在90字以内）
3. 两个列表的新闻不要重复计算，topNews是allNews的子集
4. 必须返回完整、合法的JSON，不要截断，确保最后一个括号闭合
5. **date 必须原样回填输入中该条新闻的日期**，不得改写、不得推测；输入为「日期未知」时原样输出「日期未知」

新闻列表（共${cleanedItems.length}条）：
${cleanedItems.map((n, i) => `${i + 1}. [${n.date}] [${n.source}] ${n.title} | ${n.url}`).join('\n')}`

  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.3,
      max_tokens: 8000,
    }),
  })

  if (!response.ok) {
    throw new Error(`AI API error: ${response.status}`)
  }

  const data = await response.json()
  const content = data.choices[0].message.content

  // 解析JSON（处理可能的markdown代码块）
  let jsonStr = content
  const codeBlockMatch = content.match(/```(?:json)?\n?([\s\S]*?)```/)
  if (codeBlockMatch) {
    jsonStr = codeBlockMatch[1].trim()
  }

  // 尝试多种方式解析JSON
  try {
    return JSON.parse(jsonStr)
  } catch (e) {
    console.log('首次JSON解析失败，尝试修复:', e instanceof Error ? e.message : String(e))
    
    // 尝试使用jsonrepair修复
    try {
      const repaired = jsonrepair(jsonStr)
      const result = JSON.parse(repaired)
      console.log('✅ jsonrepair修复成功')
      return result
    } catch (repairErr) {
      console.log('jsonrepair修复失败:', repairErr instanceof Error ? repairErr.message : String(repairErr))
    }
    
    // 尝试从文本中提取最外层JSON对象
    const jsonMatch = content.match(/\{[\s\S]*\}/)
    if (jsonMatch) {
      try {
        const extracted = jsonMatch[0]
        const repaired = jsonrepair(extracted)
        return JSON.parse(repaired)
      } catch (extractErr) {
        console.log('提取后修复失败:', extractErr instanceof Error ? extractErr.message : String(extractErr))
      }
    }
    
    throw new Error('无法解析AI返回的JSON')
  }
}

