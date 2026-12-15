import { NextResponse } from 'next/server'
import { PrismaClient } from '@prisma/client'
import jwt from 'jsonwebtoken'

const prisma = new PrismaClient()

const JWT_SECRET = process.env.JWT_SECRET || ''
const WECHAT_APPID = process.env.WECHAT_APPID || ''
const WECHAT_SECRET = process.env.WECHAT_SECRET || ''

// 微信接口从新加坡函数回连腾讯国内节点，实测抖动很大（0.4s ~ 16s）。
// 单次最多等 3 秒，超时重试一次，把最坏耗时收敛到 6 秒左右，避免用户干等。
const WX_TIMEOUT_MS = 3000
const WX_MAX_ATTEMPTS = 2

async function fetchWechatWithTimeout(url: string) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), WX_TIMEOUT_MS)
  try {
    return await fetch(url, { signal: controller.signal, cache: 'no-store' })
  } finally {
    clearTimeout(timer)
  }
}

export async function POST(request: Request) {
  try {
    const { code } = await request.json()

    if (!code) {
      return NextResponse.json({ error: '缺少code参数' }, { status: 400 })
    }

    if (!WECHAT_APPID || !WECHAT_SECRET) {
      return NextResponse.json({ error: '微信配置未设置' }, { status: 500 })
    }

    console.log('微信登录请求:', { code: code?.slice(0, 10) + '...', WECHAT_APPID: WECHAT_APPID?.slice(0, 5) + '...' })

    // 1. 调用微信接口换取openid
    const wxUrl = `https://api.weixin.qq.com/sns/jscode2session?appid=${WECHAT_APPID}&secret=${WECHAT_SECRET}&js_code=${code}&grant_type=authorization_code`
    console.log('请求微信接口:', wxUrl.replace(WECHAT_SECRET, '***'))
    
    let wxData: any = null

    for (let attempt = 1; attempt <= WX_MAX_ATTEMPTS; attempt++) {
      const startedAt = Date.now()
      try {
        const wxRes = await fetchWechatWithTimeout(wxUrl)
        wxData = await wxRes.json()
        console.log(`微信接口返回(${Date.now() - startedAt}ms):`, wxData)
        break
      } catch (err: any) {
        const reason =
          err?.name === 'AbortError'
            ? `${WX_TIMEOUT_MS}ms 超时`
            : String(err?.message || err)
        console.error(
          `微信接口请求失败(第 ${attempt}/${WX_MAX_ATTEMPTS} 次, ${Date.now() - startedAt}ms):`,
          reason
        )
        if (attempt === WX_MAX_ATTEMPTS) {
          return NextResponse.json(
            { error: '微信登录服务响应过慢，请重试' },
            { status: 504 }
          )
        }
      }
    }

    if (!wxData) {
      return NextResponse.json({ error: '微信登录失败' }, { status: 500 })
    }

    if (wxData.errcode) {
      // 40029=code 无效，40163=code 已被使用：多因首轮其实已到微信、只是响应没回来就超时重试了。
      // 给可操作的提示，让用户再点一次（客户端会重新 Taro.login 取新 code）。
      const retryable = wxData.errcode === 40029 || wxData.errcode === 40163
      return NextResponse.json(
        {
          error: retryable
            ? '登录超时，请再试一次'
            : `微信接口错误: ${wxData.errmsg}`,
        },
        { status: 400 }
      )
    }

    const { openid } = wxData

    // 2. 查找或创建用户（openid 不再唯一，一个 User 可绑定多个微信openid，但每个 openid 只对应一个 User）
    let user = await prisma.user.findFirst({ where: { openid } })

    if (!user) {
      // 创建新用户
      user = await prisma.user.create({
        data: {
          openid,
          username: `wx_${openid.slice(-8)}`,
          password: '', // 微信用户无密码
          nickname: '微信用户',
        },
      })
    }

    // 3. 生成JWT
    const token = jwt.sign(
      { userId: user.id, username: user.username },
      JWT_SECRET,
      { expiresIn: '7d' }
    )

    return NextResponse.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        nickname: user.nickname,
      },
    })
  } catch (error) {
    console.error('微信登录失败:', error)
    return NextResponse.json({ error: '登录失败' }, { status: 500 })
  }
}
