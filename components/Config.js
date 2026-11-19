/**
 * 配置中心
 *
 * 设计原则：能少填就少填。
 *   - 只填 cookie 就能用，命令按收藏夹名自动生成
 *   - 用户配置 config/config/config.yaml 首次启动自动生成
 *   - 之后改配置被 chokidar 监听，即时生效，不用重启
 *   - 缺的字段自动用 default_config 里的默认值补齐（不写回文件，保留你的注释）
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import chokidar from 'chokidar'
import YAML from 'yaml'
import YamlReader from './YamlReader.js'
import { CONFIG_DIR, COOKIE_FILE, DEFAULT_CONFIG_FILE, USER_CONFIG_FILE, ensureDirs } from './paths.js'
import { log } from './logger.js'

/** 默认 UA / Referer，跟着浏览器版本走即可 */
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const DEFAULT_REFERER = 'https://www.douyin.com/user/self?from_tab_name=main&showSubTab=favorite_folder&showTab=favorite_collection'

/** 兜底默认值：yaml 里没写就用这里的 */
const DEFAULTS = {
  cookie: '',
  commands: [],
  exclude: [],
  autoCommands: true,
  defaultType: 'auto',
  groups: [],
  ua: DEFAULT_UA,
  referer: DEFAULT_REFERER,
  pageSize: 20,
  maxImages: 30,
  imageBatch: 9,
  maxFileMB: 80,
  recentSkip: 15,
  maxPages: 400,
  refreshMs: 30 * 60 * 1000,
  // 抖音视频直链约 3 小时过期，全量校准要早于这个时间
  fullRefreshMs: 2 * 60 * 60 * 1000,
  transcode: true,
  autoExportEnv: true,
  sendLink: true
}

/** 允许在 yaml 里覆盖的字段 */
const CONFIG_KEYS = Object.keys(DEFAULTS)

class Config {
  constructor () {
    /** @type {object|null} 合并后的配置缓存 */
    this.cache = null
    /** 配置版本号：文件每次变动 +1，依赖方据此失效自己的缓存 */
    this.version = 0
    /** cookie 文件缓存（mtime 变了才重读） */
    this.cookieFile = { text: '', mtime: -1 }
    this.init()
    this.watch()
  }

  /** 保证配置目录/文件存在 */
  init () {
    ensureDirs()
    fs.mkdirSync(path.dirname(USER_CONFIG_FILE), { recursive: true })
    if (!fs.existsSync(USER_CONFIG_FILE)) {
      try {
        fs.copyFileSync(DEFAULT_CONFIG_FILE, USER_CONFIG_FILE)
        log.info('已生成用户配置 config/config/config.yaml，填入 cookie 即可使用')
      } catch (e) {
        log.error('生成用户配置失败：' + e.message)
      }
    }
  }

  /** 监听配置变化，改完立即生效 */
  watch () {
    if (this.watcher) return
    this.watcher = chokidar.watch([USER_CONFIG_FILE, COOKIE_FILE], { ignoreInitial: true })
    this.watcher.on('change', (file) => {
      this.cache = null
      this.version++
      this.cookieFile.mtime = -1
      log.info(`配置已更新：${path.basename(file)}`)
    })
    this.watcher.on('add', () => {
      this.cache = null
      this.version++
    })
    if (this.watcher.unref) this.watcher.unref()
  }

  /** 读取并合并配置（默认值 + 用户值） */
  getAll (force = false) {
    if (this.cache && !force) return this.cache
    const def = this.readYaml(DEFAULT_CONFIG_FILE)
    const user = this.readYaml(USER_CONFIG_FILE)
    const merged = { ...DEFAULTS }
    for (const key of CONFIG_KEYS) {
      if (def[key] !== undefined) merged[key] = def[key]
      if (user[key] !== undefined && user[key] !== null && user[key] !== '') merged[key] = user[key]
    }
    this.cache = this.normalize(merged)
    return this.cache
  }

  /** 取单个配置项 */
  get (key) {
    return this.getAll()[key]
  }

  readYaml (file) {
    try {
      const reader = new YamlReader(file)
      return reader.jsonData || {}
    } catch (e) {
      log.error(`读取 ${path.basename(file)} 失败：${e.message}`)
      return {}
    }
  }

  /** 配置规范化 + 类型兜底 */
  normalize (src) {
    const cfg = { ...DEFAULTS, ...src }

    cfg.commands = normalizeCommands(src.commands)
    cfg.exclude = toArray(src.exclude)
    cfg.groups = toArray(src.groups).map(String)
    cfg.autoCommands = src.autoCommands !== false && src.autoCommands !== 'false'
    cfg.transcode = src.transcode !== false && src.transcode !== 'false'
    cfg.autoExportEnv = src.autoExportEnv !== false && src.autoExportEnv !== 'false'
    cfg.sendLink = src.sendLink !== false && src.sendLink !== 'false'
    cfg.defaultType = normalizeType(src.defaultType)

    cfg.pageSize = clampInt(cfg.pageSize, 5, 20, 20)
    cfg.maxImages = clampInt(cfg.maxImages, 1, 35, 30)
    cfg.imageBatch = clampInt(cfg.imageBatch, 1, 9, 9)
    cfg.maxFileMB = clampInt(cfg.maxFileMB, 1, 500, 80)
    cfg.recentSkip = clampInt(cfg.recentSkip, 0, 200, 15)
    cfg.maxPages = clampInt(cfg.maxPages, 1, 2000, 400)
    cfg.refreshMs = clampInt(cfg.refreshMs, 60 * 1000, 24 * 3600 * 1000, DEFAULTS.refreshMs)
    cfg.fullRefreshMs = clampInt(cfg.fullRefreshMs, cfg.refreshMs, 7 * 24 * 3600 * 1000, DEFAULTS.fullRefreshMs)
    cfg.ua = String(cfg.ua || DEFAULT_UA).trim()
    cfg.referer = String(cfg.referer || DEFAULT_REFERER).trim()

    const cookie = this.resolveCookie(src.cookie)
    cfg.cookie = cookie.text
    cfg.cookieSource = cookie.source
    cfg.cookieHash = cookieFingerprint(cookie.text)

    return cfg
  }

  /**
   * cookie 来源优先级：
   *   1. config.yaml 里的 cookie
   *   2. config/cookie.txt（改文件即时生效，不用重启）
   */
  resolveCookie (inline) {
    let text = cleanCookieText(inline)
    if (text) return { text, source: 'config/config/config.yaml' }

    try {
      const stat = fs.statSync(COOKIE_FILE)
      if (stat.mtimeMs !== this.cookieFile.mtime) {
        this.cookieFile = { text: cleanCookieText(fs.readFileSync(COOKIE_FILE, 'utf8')), mtime: stat.mtimeMs }
      }
      if (this.cookieFile.text) return { text: this.cookieFile.text, source: 'config/cookie.txt' }
    } catch {}
    return { text: '', source: '' }
  }

  /** 当前 cookie（每次都会检查 cookie.txt 是否变动） */
  getCookie () {
    const cfg = this.getAll()
    if (cfg.cookie) return { text: cfg.cookie, source: cfg.cookieSource, hash: cfg.cookieHash }
    const fresh = this.resolveCookie('')
    return { text: fresh.text, source: fresh.source, hash: cookieFingerprint(fresh.text) }
  }
}

/** 命令配置支持三种写法：字符串 / {cmd,name} / {cmd,collectionId,type} */
function normalizeCommands (input) {
  if (!Array.isArray(input)) return []
  const out = []
  const seen = new Set()
  for (const item of input) {
    let cmd = ''
    let name = ''
    let collectionId = ''
    let type = 'auto'
    if (typeof item === 'string') {
      cmd = item.trim()
    } else if (item && typeof item === 'object') {
      name = String(item.name || item.collection || '').trim()
      cmd = String(item.cmd || item.command || '').trim()
      collectionId = String(item.collectionId || item.collects_id || item.id || '').trim()
      type = normalizeType(item.type)
    }
    cmd = cmd.replace(/^#/, '').trim()
    if (!cmd && name) cmd = '随机' + name
    if (!cmd || seen.has(cmd)) continue
    if (!name) name = cmd.replace(/^随机/, '') || cmd
    seen.add(cmd)
    out.push({ cmd, name, collectionId, type })
  }
  return out
}

function normalizeType (value) {
  const v = String(value || 'auto').toLowerCase()
  if (v === 'video' || v === '视频') return 'video'
  if (v === 'image' || v === 'images' || v === '图集' || v === '图片') return 'image'
  return 'auto'
}

function toArray (value) {
  if (Array.isArray(value)) return value.filter((x) => x !== null && x !== undefined && x !== '')
  if (value === null || value === undefined || value === '') return []
  return [value]
}

function clampInt (value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

/** 去掉 Cookie: 前缀、引号、换行，拼成标准的一行 */
export function cleanCookieText (text) {
  let s = String(text || '')
  s = s.replace(/^\uFEFF/, '').trim()
  s = s.replace(/^cookie\s*[:：]\s*/i, '')
  s = s.replace(/^['"`]+|['"`]+$/g, '')
  s = s.replace(/[\r\n]+/g, '; ')
  return s
    .split(';')
    .map((x) => x.trim())
    .filter((x) => x && x.includes('='))
    .join('; ')
}

/** cookie 指纹：用于判断 cookie 是否换过（忽略顺序） */
export function cookieFingerprint (text) {
  const pairs = String(text || '')
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean)
    .sort()
  return crypto.createHash('sha256').update(pairs.join('; ')).digest('hex').slice(0, 16)
}

/** 粗略判断是否登录（有 sessionid 才算） */
export function hasLoginCookie (text) {
  return /(^|;\s*)(sessionid|sessionid_ss|sid_guard|sid_tt)\s*=/.test(String(text || ''))
}

export default new Config()
export { DEFAULTS, CONFIG_KEYS, CONFIG_DIR }
