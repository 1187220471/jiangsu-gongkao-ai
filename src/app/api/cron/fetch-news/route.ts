import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { requireCronSecret } from '@/lib/cronAuth'
import { aiFilter } from '@/lib/newsAi'

// 强制动态渲染，防止边缘缓存导致日期错误
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

// ============ 网站配置 ============

// ============ 日期解析 ============

/** 只保留近 N 天发布的新闻（有日期但超期 → 丢弃；无日期 → 保留并标注「日期未知」） */
const RECENT_DAYS = 3
const UNKNOWN_DATE = '日期未知'

const DATE_PATTERNS: RegExp[] = [
  /t(\d{4})(\d{2})(\d{2})_/, // t20261012_
  /\/(\d{4})\/(\d{2})\/(\d{2})\//, // /2026/10/12/
  /\/(\d{4})\/(\d{2})(\d{2})\//, // /2026/1012/
  /\/(\d{4})-(\d{2})-(\d{2})\//, // /2026-10-12/
]

function validYmd(y: string, m: string, d: string): string | null {
  const yy = +y, mm = +m, dd = +d
  if (yy < 2020 || yy > 2030 || mm < 1 || mm > 12 || dd < 1 || dd > 31) return null
  return `${y}-${m}-${d}`
}

/**
 * 从 URL 解析发布日期。
 * ⚠️ 解析不出时返回 null —— 绝不兜底为「今天」（旧实现兜底为今天，导致 53% 的新闻
 *    日期被伪造为抓取当天）。
 */
function dateFromUrl(url: string): string | null {
  for (const p of DATE_PATTERNS) {
    const m = url.match(p)
    if (m) {
      const v = validYmd(m[1], m[2], m[3])
      if (v) return v
    }
  }
  // 新华报业网/交汇点：/content/s<24位hex>.html，前 8 位 hex 即 MongoDB ObjectId 时间戳
  const oid = url.match(/\/s([0-9a-f]{24})\.html/i)
  if (oid) {
    const ts = parseInt(oid[1].slice(0, 8), 16) * 1000
    if (ts > 1577836800000 && ts < 1893456000000) {
      // 转为北京时间自然日
      return new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10)
    }
  }
  return null
}

/** 相对/协议相对链接 → 绝对链接 */
function absUrl(origin: string, href: string): string {
  if (href.startsWith('//')) return 'https:' + href
  if (href.startsWith('http')) return href
  if (href.startsWith('/')) return origin + href
  return origin + '/' + href.replace(/^\.\//, '')
}

/** 北京时间「今天」 */
function beijingToday(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

/** 导航/栏目类噪声标题 */
const NOISE_TITLE = /^(要闻|时政|国内|国际|社会|评论|观点|图片|视频|专题|更多|首页|登录|注册|·?\s*更\s*多\s*·?|.*&middot;.*|.*&nbsp;.*)$/

interface NewsLink {
  title: string
  url: string
  source: string
}

interface SiteConfig {
  name: string
  url: string
  encoding: 'utf-8' | 'gb2312'
  origin: string
  /** 文章链接形态（收紧后天然排除导航/栏目链接，且 URL 自带日期） */
  href?: RegExp
  /** 结构特殊的站点自定义提取 */
  custom?: (html: string) => NewsLink[]
}

/**
 * 通用提取器：只接受「符合该站真实文章 URL 形态」的链接。
 * 收紧链接形态可一并解决两个问题——排除导航/栏目链接，且 URL 自带日期。
 */
function extractAnchors(html: string, origin: string, source: string, hrefPattern: RegExp, limit = 15): NewsLink[] {
  const results: NewsLink[] = []
  const re = /<a[^>]*href="([^"]+)"[^>]*>([^<]{8,90})<\/a>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) && results.length < limit) {
    if (!hrefPattern.test(m[1])) continue
    const title = m[2].replace(/<[^>]+>/g, '').replace(/&[a-z]+;/gi, '').trim()
    if (!title || title.length < 8 || NOISE_TITLE.test(title)) continue
    results.push({ title, url: absUrl(origin, m[1]), source })
  }
  return results
}

const SITES: SiteConfig[] = [
  {
    name: '江苏省人民政府网',
    url: 'https://www.jiangsu.gov.cn/',
    encoding: 'utf-8' as const,
    origin: 'https://www.jiangsu.gov.cn',
    href: /\/art\/\d{4}\/\d{2}\/\d{2}\/art_\d+_\d+\.html/,
  },
  {
    name: '中共江苏省委新闻网',
    url: 'http://www.zgjssw.gov.cn/',
    encoding: 'utf-8' as const,
    origin: 'http://www.zgjssw.gov.cn',
    href: /\/(?:yaowen|fabuting|zhiduhuibian)\/\d{6}\/t\d{8}_\d+\.shtml/,
  },
  {
    name: '中国江苏网',
    url: 'https://jsnews.jschina.com.cn/jsyw/',
    encoding: 'utf-8' as const,
    origin: 'https://jsnews.jschina.com.cn',
    href: /\/jsyw\/\d{6}\/t\d{8}_[0-9a-z]+/,
  },
  {
    // 该站 URL 无日期，但 ID 是 MongoDB ObjectId（前 8 位 hex 可解出发布时间）
    name: '新华报业网',
    url: 'https://www.xhby.net/xjiangsu',
    encoding: 'utf-8' as const,
    origin: 'https://www.xhby.net',
    custom: (html: string): NewsLink[] => {
      const results: NewsLink[] = []
      const re =
        /<div class="article-li"[^>]*>[\s\S]*?<a[^>]*href="([^"]*\/content\/s[0-9a-f]{24}\.html)"[^>]*>[\s\S]*?<div class="title">([^<]{8,90})<\/div>/gi
      let m: RegExpExecArray | null
      while ((m = re.exec(html)) && results.length < 15) {
        const title = m[2].replace(/<[^>]+>/g, '').trim()
        if (!title || NOISE_TITLE.test(title)) continue
        results.push({ title, url: absUrl('https://www.xhby.net', m[1]), source: '新华报业网' })
      }
      return results
    },
  },
  {
    name: '中国新闻网|江苏',
    url: 'https://www.js.chinanews.com.cn/',
    encoding: 'gb2312' as const,
    origin: 'https://www.js.chinanews.com.cn',
    href: /\/news\/\d{4}\/\d{4}\/\d+\.html/,
  },
  {
    name: '扬子晚报网',
    url: 'https://www.yzwb.net/',
    encoding: 'utf-8' as const,
    origin: 'https://www.yzwb.net',
    href: /\/news\/\w+\/\d{6}\/t\d{8}_\d+\.html/,
  },
]

async function fetchSite(site: SiteConfig) {
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)

    const response = await fetch(site.url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      signal: controller.signal,
    })
    clearTimeout(timeout)

    if (!response.ok) {
      return { site: site.name, error: `HTTP ${response.status}`, results: [] }
    }

    const buffer = await response.arrayBuffer()
    const html = new TextDecoder(site.encoding || 'utf-8').decode(buffer)
    const links = site.custom ? site.custom(html) : extractAnchors(html, site.origin, site.name, site.href!)

    // 统一解析发布日期：解析不出 → 标注「日期未知」（绝不兜底为今天）
    const results = links.map((l) => ({ ...l, date: dateFromUrl(l.url) ?? UNKNOWN_DATE }))

    return { site: site.name, results, count: results.length }
  } catch (err: any) {
    return { site: site.name, error: err.message, results: [] }
  }
}

// ============ Cron 入口 ============

export async function GET(request: NextRequest) {
  const cronDenied = requireCronSecret(request)
  if (cronDenied) return cronDenied

  const startTime = Date.now()
  let logStatus = 'success'
  let logMessage = ''
  let logDetail = ''

  try {
    const apiKey = process.env.DEEPSEEK_API_KEY || process.env.DASHSCOPE_API_KEY
    if (!apiKey) {
      logStatus = 'failed'
      logMessage = 'AI API Key not configured'
      await prisma.cronExecutionLog.create({
        data: { jobName: 'fetch-news', status: logStatus, message: logMessage },
      })
      return NextResponse.json({ error: 'AI API Key not configured' }, { status: 500 })
    }

    // 检查今天是否已经有数据
    const today = beijingToday()
    const existing = await prisma.dailyNews.findUnique({
      where: { date: today },
    })
    if (existing) {
      logStatus = 'skipped'
      logMessage = `今日新闻已存在 (${today})，跳过重复执行`
      await prisma.cronExecutionLog.create({
        data: { jobName: 'fetch-news', status: logStatus, message: logMessage },
      })
      return NextResponse.json({
        success: true,
        date: today,
        message: '今日新闻已存在，跳过重复执行',
        skipped: true,
      })
    }

    console.log(`[${new Date().toISOString()}] 开始抓取每日新闻...`)

    // 1. 抓取所有网站
    const results = await Promise.all(SITES.map(fetchSite))
    let rawNews: any[] = []
    const siteErrors: string[] = []
    for (const r of results) {
      if (r.error) {
        console.log(`❌ ${r.site}: ${r.error}`)
        siteErrors.push(`${r.site}: ${r.error}`)
      } else {
        console.log(`✅ ${r.site}: ${r.count} 条`)
        rawNews = rawNews.concat(r.results)
      }
    }

    // 去重
    const seen = new Set()
    const uniqueNews = rawNews.filter(n => {
      const key = n.title.slice(0, 20)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })

    // 时效过滤：有日期但超出 RECENT_DAYS 天的丢弃；「日期未知」的保留（前端标注）
    const cutoff = new Date(Date.now() + 8 * 3600 * 1000 - RECENT_DAYS * 86400000).toISOString().slice(0, 10)
    const recentNews = uniqueNews.filter((n) => n.date === UNKNOWN_DATE || n.date >= cutoff)
    const unknownCount = recentNews.filter((n) => n.date === UNKNOWN_DATE).length

    console.log(
      `📊 原始抓取: ${rawNews.length} 条，去重后: ${uniqueNews.length} 条，时效过滤后: ${recentNews.length} 条（丢弃旧闻 ${uniqueNews.length - recentNews.length} 条，日期未知 ${unknownCount} 条）`
    )

    if (recentNews.length === 0) {
      logStatus = 'failed'
      logMessage = '未抓取到任何新闻'
      logDetail = siteErrors.join('; ')
      await prisma.cronExecutionLog.create({
        data: { jobName: 'fetch-news', status: logStatus, message: logMessage, detail: logDetail },
      })
      return NextResponse.json({ error: '未抓取到任何新闻' }, { status: 500 })
    }

    // 2. AI过滤精选
    console.log('🤖 开始AI过滤...')
    const aiResult = await aiFilter(recentNews, apiKey)
    const topNews = aiResult.topNews || []
    const allNews = aiResult.allNews || []

    console.log(`✅ AI初筛完成，共 ${allNews.length} 条（≥6分）`)
    console.log(`✅ AI精选完成，共 ${topNews.length} 条`)

    // 3. 存入数据库
    await prisma.dailyNews.upsert({
      where: { date: today },
      update: {
        topNews: JSON.stringify(topNews),
        allNews: JSON.stringify(allNews),
      },
      create: {
        date: today,
        topNews: JSON.stringify(topNews),
        allNews: JSON.stringify(allNews),
      },
    })

    const duration = Date.now() - startTime
    logMessage = `成功: ${today}, topNews=${topNews.length}, allNews=${allNews.length}, 耗时${duration}ms`
    if (siteErrors.length > 0) {
      logDetail = `部分站点失败: ${siteErrors.join('; ')}`
    }
    await prisma.cronExecutionLog.create({
      data: { jobName: 'fetch-news', status: logStatus, message: logMessage, detail: logDetail },
    })

    console.log(`✅ 已存入数据库: ${today}`)

    return NextResponse.json({
      success: true,
      date: today,
      topCount: topNews.length,
      allCount: allNews.length,
      topNews,
      allNews,
    })
  } catch (error: any) {
    console.error('抓取每日新闻失败:', error)
    logStatus = 'failed'
    logMessage = error.message || '执行失败'
    logDetail = error.stack || ''
    await prisma.cronExecutionLog.create({
      data: { jobName: 'fetch-news', status: logStatus, message: logMessage, detail: logDetail },
    })
    return NextResponse.json(
      { error: error.message || '执行失败' },
      { status: 500 }
    )
  }
}
