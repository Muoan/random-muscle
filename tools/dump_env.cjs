#!/usr/bin/env node
/**
 * 导出抖音浏览器会话密钥（websign_env.json）
 *
 * 使用 Yunzai 自带的 puppeteer + 本机 Chrome，无需额外安装。
 * 插件会在需要时自动调用，一般不用手动跑。
 *
 * 用法：
 *   node tools/dump_env.js --cookie-file ./cookie.txt --out ./lib/reverse/websign_env.json
 *   node tools/dump_env.js --cookie "sessionid=..." --bin /usr/bin/chromium
 */
const fs = require('fs')
const path = require('path')

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const TARGET_URL = 'https://www.douyin.com/user/self?from_tab_name=main&showSubTab=favorite_folder&showTab=favorite_collection'

function parseArgs (argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (!key.startsWith('--')) continue
    const name = key.slice(2)
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      out[name] = next
      i++
    } else {
      out[name] = true
    }
  }
  return out
}

function findChrome (explicit) {
  const candidates = [
    explicit,
    process.env.CHROME_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/mys-chromium/chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ]
  for (const file of candidates) {
    try {
      if (file && fs.existsSync(file)) return file
    } catch {}
  }
  return ''
}

function loadPuppeteer () {
  const roots = [
    process.cwd(),
    path.join(__dirname, '..'),
    path.join(__dirname, '..', '..'),
    path.join(__dirname, '..', '..', '..')
  ]
  try { return require('puppeteer') } catch {}
  for (const root of roots) {
    try { return require(path.join(root, 'node_modules', 'puppeteer')) } catch {}
  }
  throw new Error('未找到 puppeteer，请确认插件放在 Yunzai/plugins 目录下（云崽自带该依赖）')
}

function parseCookies (text) {
  const cookies = []
  for (const pair of String(text || '').split(';')) {
    const item = pair.trim()
    if (!item || !item.includes('=')) continue
    const idx = item.indexOf('=')
    const name = item.slice(0, idx).trim()
    const value = item.slice(idx + 1).trim()
    if (!name) continue
    cookies.push({ name, value, domain: '.douyin.com', path: '/', secure: true })
  }
  return cookies
}

async function setCookies (page, cookies) {
  // 优先 CDP，跨 puppeteer 版本更稳
  try {
    const client = await page.createCDPSession()
    await client.send('Network.enable')
    await client.send('Network.setCookies', { cookies })
    return 'cdp'
  } catch (e) {}
  try {
    await page.setCookie(...cookies)
    return 'page'
  } catch (e) {}
  const ctx = page.browserContext && page.browserContext()
  if (ctx && typeof ctx.setCookie === 'function') {
    await ctx.setCookie(...cookies)
    return 'context'
  }
  throw new Error('写入 Cookie 失败')
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main () {
  const args = parseArgs(process.argv.slice(2))
  const cookieFile = args['cookie-file'] || args.cookieFile
  let cookie = args.cookie && args.cookie !== true ? String(args.cookie) : ''
  if (!cookie && cookieFile) cookie = fs.readFileSync(cookieFile, 'utf8')
  cookie = String(cookie || '').replace(/[\r\n]+/g, '; ').trim()
  if (!cookie) throw new Error('缺少 cookie（--cookie 或 --cookie-file）')

  const out = args.out || path.join(__dirname, '..', 'lib', 'reverse', 'websign_env.json')
  const ua = args.ua || DEFAULT_UA
  const bin = findChrome(args.bin && args.bin !== true ? args.bin : '')
  const timeout = Number(args.timeout) || 60000

  const puppeteer = loadPuppeteer()
  const launchArgs = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-blink-features=AutomationControlled',
    '--window-size=1920,1080',
    '--user-agent=' + ua
  ]

  let browser
  try {
    browser = await puppeteer.launch({
      headless: true,
      executablePath: bin || undefined,
      args: launchArgs,
      protocolTimeout: 180000,
      defaultViewport: { width: 1920, height: 1080 }
    })
    const page = await browser.newPage()
    try { await page.setUserAgent(ua) } catch {}
    await setCookies(page, parseCookies(cookie))

    try {
      await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout })
    } catch (e) {
      // 即使超时也继续尝试读取页面状态
      process.stderr.write('[dump_env] 打开页面超时，继续尝试：' + e.message + '\n')
    }

    let ready = false
    for (let i = 0; i < 20; i++) {
      await sleep(1500)
      const state = await page.evaluate(() => {
        const hasSdk = typeof window.securitySDK !== 'undefined' || !!localStorage.getItem('web_runtime_security_uid')
        let uid = ''
        try {
          uid = (window.SSR_RENDER_DATA && window.SSR_RENDER_DATA.app && window.SSR_RENDER_DATA.app.odin && window.SSR_RENDER_DATA.app.odin.user_id) || ''
        } catch (e) {}
        return { hasSdk, uid: String(uid || '') }
      }).catch(() => ({ hasSdk: false, uid: '' }))
      if (state.hasSdk && state.uid) { ready = true; break }
      if (state.hasSdk && i >= 6) { ready = true }
      if (state.uid) ready = true
    }

    const info = await page.evaluate(() => {
      const result = {
        localStorage: {},
        cookie: document.cookie,
        href: location.href,
        ua: navigator.userAgent,
        ssr_user_id: '',
        has_securitySDK: !!window.securitySDK,
        has_use: typeof window.use === 'function'
      }
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i)
          result.localStorage[key] = localStorage.getItem(key)
        }
      } catch (e) {}
      try {
        result.ssr_user_id = String(
          (window.SSR_RENDER_DATA && window.SSR_RENDER_DATA.app && window.SSR_RENDER_DATA.app.odin && window.SSR_RENDER_DATA.app.odin.user_id) || ''
        )
      } catch (e) {}
      return result
    })

    if (!info.has_use) process.stderr.write('[dump_env] 警告：未检测到 window.use，密钥可能不完整\n')
    if (!info.ssr_user_id) process.stderr.write('[dump_env] 警告：没有读到登录用户 ID，Cookie 可能已失效\n')

    fs.mkdirSync(path.dirname(out), { recursive: true })
    const tmp = out + '.tmp-' + process.pid
    fs.writeFileSync(tmp, JSON.stringify(info, null, 1))
    fs.renameSync(tmp, out)

    process.stdout.write('\n__ENV_RESULT__' + JSON.stringify({
      ok: !!info.has_use,
      url: out,
      userId: info.ssr_user_id,
      ready: !!ready,
      keys: Object.keys(info.localStorage).length,
      goto: info.href
    }) + '\n')
    if (!info.has_use) process.exitCode = 2
  } finally {
    if (browser) {
      try { await browser.close() } catch {}
    }
  }
}

main().catch((e) => {
  process.stderr.write('[dump_env] 失败：' + ((e && e.stack) || e) + '\n')
  process.exit(1)
})
