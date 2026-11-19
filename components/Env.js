/**
 * 签名环境（lib/reverse/websign_env.json）自动管理
 *
 * 以前要手动跑 tools/dump_env.py，现在全自动：
 *   - 文件不存在 / 不可用 → 用无头浏览器导出（约 5~10 秒）
 *   - cookie 换了 → 自动重新导出
 *   - 签名失败 → 上层可强制重建一次
 *
 * 导出优先用 Node + puppeteer（云崽自带依赖），失败再退回 python + playwright。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { ROOT, DATA_DIR, ENV_FILE, ensureDirs } from './paths.js'
import { cookieFingerprint } from './Config.js'
import { log } from './logger.js'

const SESSION_DIR = path.join(DATA_DIR, 'session')

let inflight = null
let lastHash = ''
let memWebId = ''

/** 读环境文件（读不到返回 null） */
export function readEnvFile () {
  try { return JSON.parse(fs.readFileSync(ENV_FILE, 'utf8')) } catch { return null }
}

/** 环境是否可用：有 webSignUrl 密钥、有 localStorage、知道账号 id */
export function envHealthy (env) {
  if (!env || typeof env !== 'object') return false
  if (!env.has_use) return false
  if (!env.localStorage || !Object.keys(env.localStorage).length) return false
  if (!env.ssr_user_id) return false
  return true
}

/** 环境元信息 */
export function envMeta (env) {
  return (env && env._meta) || {}
}

/** 给状态命令用的摘要 */
export function envSummary () {
  const env = readEnvFile()
  const meta = envMeta(env)
  return {
    exists: !!env,
    healthy: envHealthy(env),
    hasUse: !!(env && env.has_use),
    userId: (env && env.ssr_user_id) || '',
    exportedAt: meta.exportedAt || 0,
    source: meta.source || '',
    cookieMatched: !!(meta.cookieHash && meta.cookieHash === lastHash),
    file: path.relative(ROOT, ENV_FILE)
  }
}

/** webid 从签名环境里的 tea 缓存自动取（不用手填） */
export function webIdFromEnv () {
  if (memWebId) return memWebId
  try {
    const env = readEnvFile()
    const raw = env && env.localStorage && env.localStorage['__tea_cache_tokens_6383']
    if (!raw) return ''
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    memWebId = String(parsed.web_id || '')
  } catch {}
  return memWebId
}

/** 原子写，避免签名子进程读到半个文件 */
function writeEnvAtomic (env) {
  ensureDirs()
  fs.mkdirSync(path.dirname(ENV_FILE), { recursive: true })
  const tmp = ENV_FILE + '.tmp-' + process.pid
  fs.writeFileSync(tmp, JSON.stringify(env, null, 1))
  fs.renameSync(tmp, ENV_FILE)
}

/** 把最新 cookie 同步进环境（secsdk 补环境会读它） */
export function syncCookieIntoEnv (cookie) {
  if (!cookie) return
  const env = readEnvFile()
  if (!env || env.cookie === cookie) return
  env.cookie = cookie
  try { writeEnvAtomic(env) } catch {}
}

/** 跑导出脚本，统一超时与输出处理 */
function runDump (cmd, args, timeout) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd: ROOT, timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: err ? (err.killed ? '超时' : String(stderr || err.message || '').slice(-800)) : ''
        })
      })
  })
}

function pickError (result) {
  const text = (result.stderr || '') + '\n' + (result.stdout || '')
  const line = text.split('\n').map((x) => x.trim()).filter(Boolean).reverse()
    .find((x) => /error|失败|不存在|not found|未找到|Exception/i.test(x))
  return line || result.error || '未知错误'
}

/** 真正导出的流程：puppeteer → playwright */
async function exportEnv (cookie) {
  ensureDirs()
  fs.mkdirSync(SESSION_DIR, { recursive: true })
  const cookieFile = path.join(SESSION_DIR, 'cookie.txt')
  fs.writeFileSync(cookieFile, cookie, { mode: 0o600 })
  const out = path.join(SESSION_DIR, 'websign_env.json')
  try { fs.rmSync(out, { force: true }) } catch {}

  const attempts = [
    { name: 'puppeteer', cmd: process.execPath, args: [path.join(ROOT, 'tools', 'dump_env.cjs'), '--cookie-file', cookieFile, '--out', out] },
    { name: 'playwright', cmd: process.env.PYTHON || 'python3', args: [path.join(ROOT, 'tools', 'dump_env.py'), '--cookie', cookieFile, '--out', out] }
  ]

  const errors = []
  for (const attempt of attempts) {
    log.info(`正在导出签名环境（${attempt.name}）…`)
    const result = await runDump(attempt.cmd, attempt.args, 300000)
    if (!result.ok) {
      errors.push(`${attempt.name}: ${pickError(result)}`)
      log.warn(`${attempt.name} 导出失败：${pickError(result)}`)
      continue
    }
    let env = null
    try {
      env = JSON.parse(fs.readFileSync(out, 'utf8'))
    } catch {
      errors.push(`${attempt.name}: 输出文件不可读`)
      continue
    }
    if (!envHealthy(env)) {
      errors.push(`${attempt.name}: 页面未登录或密钥不完整（检查 cookie 是否有效）`)
      continue
    }
    env.cookie = cookie
    env._meta = { cookieHash: cookieFingerprint(cookie), exportedAt: Date.now(), source: attempt.name }
    writeEnvAtomic(env)
    // 导出用的临时文件里带着 cookie 和密钥，用完即删
    try { fs.rmSync(cookieFile, { force: true }) } catch {}
    try { fs.rmSync(out, { force: true }) } catch {}
    lastHash = env._meta.cookieHash
    memWebId = ''
    log.info(`签名环境已更新（${attempt.name}），账号 ${env.ssr_user_id}`)
    return { env, exported: true }
  }

  throw new Error('签名环境导出失败 → ' + errors.join(' | '))
}

/**
 * 保证签名环境可用
 * @param {{cookie?:string, force?:boolean}} opts
 * @returns {Promise<{env:object|null, exported:boolean, warning?:string}>}
 */
export async function ensureEnv (opts = {}) {
  const { cookie = '', force = false } = opts
  lastHash = cookieFingerprint(cookie)

  if (!force) {
    const env = readEnvFile()
    if (envHealthy(env) && envMeta(env).cookieHash === lastHash) {
      syncCookieIntoEnv(cookie)
      return { env, exported: false }
    }
  }

  if (inflight) return inflight
  inflight = (async () => {
    try {
      return await exportEnv(cookie)
    } catch (e) {
      const old = readEnvFile()
      if (envHealthy(old)) {
        log.warn('环境导出失败，继续使用旧环境：' + e.message)
        return { env: old, exported: false, warning: e.message }
      }
      throw e
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** 插件加载时后台补齐，不阻塞启动 */
export async function warmEnv (cookie) {
  const env = readEnvFile()
  if (envHealthy(env) && envMeta(env).cookieHash === cookieFingerprint(cookie)) {
    syncCookieIntoEnv(cookie)
    return { ok: true, exported: false }
  }
  if (!cookie) return { ok: false, reason: '未配置 cookie' }
  try {
    const r = await ensureEnv({ cookie })
    return { ok: true, exported: r.exported }
  } catch (e) {
    log.warn('签名环境初始化失败：' + e.message)
    return { ok: false, reason: e.message }
  }
}
