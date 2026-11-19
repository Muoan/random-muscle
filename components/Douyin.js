/**
 * 抖音收藏夹核心
 *
 * 负责：接口请求 → 数据整理 → 本地缓存 → 随机挑选。
 *
 * 逻辑要点：
 *   1. 收藏夹列表缓存 10 分钟，自动带上每个收藏夹的总数；
 *   2. 每个收藏夹的作品（视频 + 图集）落盘缓存，重启后秒回；
 *   3. 定时增量刷新（只翻前几页，碰到重复就停），每 2 小时全量校准
 *      —— 抖音视频直链约 3 小时过期，必须早于它刷新；
 *   4. 随机时避开最近发过的、以及体积超限的。
 */
import fs from 'node:fs'
import https from 'node:https'
import path from 'node:path'
import { URL } from 'node:url'
import { DATA_DIR, TMP_DIR, ensureDirs } from './paths.js'
import Config, { hasLoginCookie } from './Config.js'
import { ensureEnv, syncCookieIntoEnv, webIdFromEnv, envSummary } from './Env.js'
import { signUrl } from './Signer.js'
import { log } from './logger.js'

/** 用到的抖音接口 */
const API = {
  collections: '/aweme/v1/web/collects/list/',
  videos: '/aweme/v1/web/collects/video/list/',
  detail: '/aweme/v1/web/aweme/detail/'
}

const CACHE_FILE = path.join(DATA_DIR, 'cache.json')
const SNAPSHOT_FILE = path.join(DATA_DIR, 'collections.json')
const COLLECTIONS_TTL = 10 * 60 * 1000
/** keep-alive，省掉反复握手 */
const agent = new https.Agent({ keepAlive: true, maxSockets: 8 })

/** 业务异常：message 直接给用户看 */
export class DouyinError extends Error {
  constructor (message, code = 'api') {
    super(message)
    this.name = 'DouyinError'
    this.code = code
  }
}

// ---------------------------------------------------------------- 状态
const state = {
  loaded: false,
  /** cid -> 收藏夹缓存 */
  entries: new Map(),
  /** cid -> 最近发过的作品 id */
  recent: new Map(),
  /** cid -> 正在进行的同步任务 { full, promise } */
  loading: new Map()
}

let collectionsCache = { at: 0, list: [] }
let commandsCache = { at: 0, list: [], version: -1 }
let saveTimer = null
let refreshing = false

/** 取（或创建）某个收藏夹的缓存对象 */
function getEntry (cid) {
  loadState()
  cid = String(cid)
  if (!state.entries.has(cid)) {
    state.entries.set(cid, {
      cid,
      name: '',
      total: 0,
      videoCount: 0,
      imageCount: 0,
      items: [],
      byId: new Map(),
      oversize: new Set(),
      updatedAt: 0,
      fullAt: 0
    })
  }
  return state.entries.get(cid)
}

// ---------------------------------------------------------------- 缓存落盘
/** 作品太大，压成数组存，省一半体积 */
function encodeItem (item) {
  return [
    item.id,
    item.type === 'image' ? 1 : 0,
    item.desc,
    item.author,
    item.digg,
    item.comment,
    item.collect,
    item.share,
    item.duration,
    item.cover,
    (item.urls || []).slice(0, 4),
    (item.images || []).slice(0, 35)
  ]
}

function decodeItem (arr) {
  if (!Array.isArray(arr) || !arr[0]) return null
  return {
    id: String(arr[0]),
    type: arr[1] === 1 ? 'image' : 'video',
    desc: arr[2] || '',
    author: arr[3] || '',
    digg: arr[4] || 0,
    comment: arr[5] || 0,
    collect: arr[6] || 0,
    share: arr[7] || 0,
    duration: arr[8] || 0,
    cover: arr[9] || '',
    urls: Array.isArray(arr[10]) ? arr[10].filter(Boolean) : [],
    images: Array.isArray(arr[11]) ? arr[11].filter(Boolean) : []
  }
}

/** 从磁盘载入缓存（只做一次） */
function loadState () {
  if (state.loaded) return
  state.loaded = true
  try {
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'))
    for (const [cid, entry] of Object.entries(raw.collections || {})) {
      const items = (entry.items || []).map(decodeItem).filter(Boolean)
      state.entries.set(cid, {
        cid,
        name: entry.name || '',
        total: entry.total || 0,
        videoCount: entry.videoCount || items.filter((x) => x.type === 'video').length,
        imageCount: entry.imageCount || items.filter((x) => x.type === 'image').length,
        items,
        byId: new Map(items.map((x) => [x.id, x])),
        oversize: new Set(Array.isArray(entry.oversize) ? entry.oversize.map(String) : []),
        updatedAt: entry.updatedAt || 0,
        fullAt: entry.fullAt || 0
      })
    }
    for (const [cid, ids] of Object.entries(raw.recent || {})) {
      if (Array.isArray(ids)) state.recent.set(cid, ids.map(String))
    }
    const count = [...state.entries.values()].reduce((sum, e) => sum + e.items.length, 0)
    if (count) log.info(`已载入缓存：${state.entries.size} 个收藏夹 / ${count} 个作品`)
  } catch {}
}

/** 2 秒防抖落盘，避免频繁写 */
function saveStateSoon () {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    flushState()
  }, 2000)
  if (saveTimer.unref) saveTimer.unref()
}

/** 立即落盘 */
function flushState () {
  try {
    ensureDirs()
    const out = { version: 4, savedAt: Date.now(), collections: {}, recent: {} }
    for (const [cid, entry] of state.entries) {
      out.collections[cid] = {
        name: entry.name,
        total: entry.total,
        videoCount: entry.videoCount,
        imageCount: entry.imageCount,
        updatedAt: entry.updatedAt,
        fullAt: entry.fullAt,
        oversize: [...entry.oversize],
        items: entry.items.map(encodeItem)
      }
    }
    for (const [cid, ids] of state.recent) out.recent[cid] = ids
    const tmp = CACHE_FILE + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(out))
    fs.renameSync(tmp, CACHE_FILE)
  } catch (e) {
    log.warn('缓存写盘失败：' + e.message)
  }
}

/** 额外的可读快照，方便别的程序/面板直接读收藏夹统计 */
function writeSnapshot () {
  try {
    ensureDirs()
    const list = [...state.entries.values()].map((entry) => ({
      id: entry.cid,
      name: entry.name,
      total: entry.total,
      videos: entry.videoCount,
      images: entry.imageCount,
      updatedAt: entry.updatedAt
    }))
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify({ updatedAt: Date.now(), collections: list }, null, 2))
  } catch {}
}

// ---------------------------------------------------------------- 请求
/** 公共请求参数（抖音 web 端那一套） */
function baseParams (extra) {
  return Object.assign({
    device_platform: 'webapp',
    aid: '6383',
    channel: 'channel_pc_web',
    update_version_code: '170400',
    pc_client_type: 1,
    pc_libra_divert: 'Linux',
    support_h265: 1,
    support_dash: 0,
    cpu_core_num: 4,
    version_code: '170400',
    version_name: '17.4.0',
    cookie_enabled: 'true',
    screen_width: 1920,
    screen_height: 1080,
    browser_language: 'zh-CN',
    browser_platform: 'Linux x86_64',
    browser_name: 'Chrome',
    browser_version: '126.0.0.0',
    browser_online: 'true',
    engine_name: 'Blink',
    engine_version: '126.0.0.0',
    os_name: 'Windows',
    os_version: '10',
    device_memory: 8,
    platform: 'PC',
    downlink: 10,
    effective_type: '4g',
    round_trip_time: 50,
    webid: webIdFromEnv() || ''
  }, extra || {})
}

/** GET 请求（用到签名后的 URL） */
function httpGet (url, cfg, cookie) {
  return new Promise((resolve, reject) => {
    let parsed
    try { parsed = new URL(url) } catch { return reject(new DouyinError('签名 URL 异常', 'sign')) }
    const req = https.request({
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      agent,
      headers: {
        'User-Agent': cfg.ua,
        Referer: cfg.referer,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        Cookie: cookie
      }
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', (e) => reject(new DouyinError('网络请求失败：' + e.message, 'network')))
    req.setTimeout(25000, () => req.destroy(new DouyinError('请求抖音超时', 'network')))
    req.end()
  })
}

/** 签名（失败时自动重建签名环境再试一次） */
async function sign (baseUrl, cookie) {
  try {
    return await signUrl(baseUrl)
  } catch (e) {
    log.warn('签名失败，重建签名环境后重试：' + e.message)
    try {
      await ensureEnv({ cookie, force: true })
    } catch (e2) {
      throw new DouyinError('签名失败，且自动修复失败：' + e2.message, 'sign')
    }
    return signUrl(baseUrl)
  }
}

/** 带签名的接口调用，统一错误信息 */
async function apiGet (apiPath, params) {
  const cfg = Config.getAll()
  const ck = Config.getCookie()
  if (!ck.text) throw new DouyinError('还没有配置抖音 Cookie，请填到 config/config/config.yaml 或 config/cookie.txt', 'no_cookie')
  if (!hasLoginCookie(ck.text)) throw new DouyinError('Cookie 不完整或未登录（缺少 sessionid），请复制完整 Cookie', 'no_login')

  // 环境过期或换了 cookie 会自动重建（已就绪时只是一次本地读，很快）
  try {
    await ensureEnv({ cookie: ck.text })
  } catch (e) {
    throw new DouyinError('签名环境不可用：' + e.message, 'sign')
  }

  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(baseParams(params))) qs.append(key, String(value))
  const base = 'https://www.douyin.com' + apiPath + '?' + qs.toString()

  const signed = await sign(base, ck.text)
  const res = await httpGet(signed, cfg, ck.text)
  if (res.status !== 200) throw new DouyinError(`抖音接口返回 HTTP ${res.status}，可能被风控，稍后再试`, 'http')

  let data
  try {
    data = JSON.parse(res.text)
  } catch {
    throw new DouyinError('抖音接口返回非 JSON（Cookie 可能已失效，或被风控拦截）', 'json')
  }
  if (data.status_code !== undefined && data.status_code !== 0) {
    const msg = data.status_msg || data.status_message || ''
    throw new DouyinError(`抖音接口错误 status_code=${data.status_code} ${msg}`.trim(), 'api')
  }
  return data
}

// ---------------------------------------------------------------- 数据整理
/** 视频直链：优先 h264，避免后面的转码 */
function videoUrls (video) {
  const out = []
  const add = (list) => {
    for (const url of list || []) if (url && !out.includes(url)) out.push(url)
  }
  add((video.play_addr_h264 || {}).url_list)
  add((video.play_addr || {}).url_list)
  add((video.play_addr_265 || {}).url_list)
  add((video.download_addr || {}).url_list)
  return out
}

/** 图集图片：优先原图，最多取 maxImages 张（去重） */
function imageUrls (images, limit) {
  const out = []
  for (const image of images || []) {
    const url = ((image.url_list || [])[0]) || ((image.download_url_list || [])[0]) || ''
    if (url && !out.includes(url)) out.push(url)
    if (limit && out.length >= limit) break
  }
  return out
}

/**
 * 把抖音的 aweme 对象整理成插件内部结构
 * @returns {object|null} 视频/图集都可能，取不到资源返回 null
 */
function cleanItem (item, maxImages) {
  if (!item || typeof item !== 'object') return null
  const id = String(item.aweme_id_str || item.aweme_id || '')
  if (!id) return null

  const author = item.author || {}
  const stat = item.statistics || {}
  const images = Array.isArray(item.images) && item.images.length ? imageUrls(item.images, maxImages) : []
  const urls = images.length ? [] : videoUrls(item.video || {})
  if (!images.length && !urls.length) return null

  const cover = ((item.video || {}).cover || (item.video || {}).origin_cover || {}).url_list || ['']
  return {
    id,
    type: images.length ? 'image' : 'video',
    desc: item.desc || '',
    author: author.nickname || '',
    digg: stat.digg_count || 0,
    comment: stat.comment_count || 0,
    collect: stat.collect_count || 0,
    share: stat.share_count || 0,
    duration: item.duration || 0,
    cover: images[0] || cover[0] || '',
    urls,
    images
  }
}

/** 收藏夹列表项整理 */
function cleanCollection (item) {
  return {
    id: String(item.collects_id_str || item.collects_id || ''),
    name: (item.collects_name || '').trim(),
    total: Number(item.total_number) || 0,
    lastTime: item.last_collect_time || 0
  }
}

// ---------------------------------------------------------------- 收藏夹
/**
 * 拉取账号下的所有收藏夹（分页，最多 5 页）
 * @param {boolean} force 忽略缓存
 */
export async function getCollections (force = false) {
  if (!force && collectionsCache.list.length && Date.now() - collectionsCache.at < COLLECTIONS_TTL) {
    return collectionsCache.list
  }
  const out = []
  let cursor = 0
  for (let page = 0; page < 5; page++) {
    const data = await apiGet(API.collections, { cursor, count: 50 })
    const list = Array.isArray(data.collects_list) ? data.collects_list : null
    if (!list) throw new DouyinError('收藏夹列表为空，Cookie 可能已失效', 'no_login')
    for (const item of list) {
      const collection = cleanCollection(item)
      if (collection.id) out.push(collection)
    }
    if (!data.has_more) break
    const next = Number(data.cursor) || 0
    if (!next || next === cursor) break
    cursor = next
  }
  if (!out.length) throw new DouyinError('没有获取到任何收藏夹，请确认账号里有收藏夹且 Cookie 有效', 'no_login')
  collectionsCache = { at: Date.now(), list: out }
  return out
}

/**
 * 有效命令列表 = 配置里写的 + 自动按收藏夹名生成的
 * @param {boolean} force 忽略缓存
 */
export async function getEffectiveCommands (force = false) {
  if (!force && commandsCache.list.length && commandsCache.version === Config.version &&
    Date.now() - commandsCache.at < COLLECTIONS_TTL) {
    return commandsCache.list
  }
  const cfg = Config.getAll()
  const collections = await getCollections()
  const out = []
  const used = new Set()

  // 1. 配置里显式写的命令优先
  for (const cmd of cfg.commands) {
    let hit = null
    if (cmd.collectionId) hit = collections.find((x) => x.id === cmd.collectionId) || null
    if (!hit && cmd.name) {
      hit = collections.find((x) => x.name === cmd.name) ||
        collections.find((x) => x.name.includes(cmd.name) || cmd.name.includes(x.name)) || null
    }
    if (hit) used.add(hit.id)
    out.push({
      cmd: cmd.cmd,
      name: (hit && hit.name) || cmd.name || cmd.cmd,
      collectionId: (hit && hit.id) || cmd.collectionId || '',
      total: (hit && hit.total) || 0,
      type: cmd.type || cfg.defaultType,
      resolved: !!(hit || cmd.collectionId),
      auto: false
    })
  }

  // 2. 其余收藏夹自动生成「随机<收藏夹名>」
  if (cfg.autoCommands) {
    for (const collection of collections) {
      if (used.has(collection.id)) continue
      if (cfg.exclude.includes(collection.name)) continue
      const cmd = '随机' + collection.name
      if (!collection.name || out.some((x) => x.cmd === cmd)) continue
      out.push({
        cmd,
        name: collection.name,
        collectionId: collection.id,
        total: collection.total,
        type: cfg.defaultType,
        resolved: true,
        auto: true
      })
    }
  }

  commandsCache = { at: Date.now(), list: out, version: Config.version }
  return out
}

/**
 * 把用户输入的「随机xx」解析成收藏夹
 * @returns {Promise<{cid:string,name:string,cmd:object|null}|null>} null 表示不是本插件的命令
 */
export async function resolveTarget (target) {
  const text = String(target || '').trim()
  if (!text) return null
  const commands = await getEffectiveCommands()
  const collections = await getCollections()

  const byCmd = commands.find((x) => x.cmd === text)
  if (byCmd) {
    if (byCmd.collectionId) return { cid: byCmd.collectionId, name: byCmd.name, cmd: byCmd }
    const names = collections.map((x) => x.name).filter(Boolean).join('、')
    throw new DouyinError(`收藏夹「${byCmd.name}」不存在。当前可用：${names || '（无）'}`, 'not_found')
  }

  const byId = collections.find((x) => x.id === text)
  if (byId) return { cid: byId.id, name: byId.name, cmd: null }

  const exact = collections.find((x) => x.name === text)
  if (exact) return { cid: exact.id, name: exact.name, cmd: null }

  const fuzzy = collections.find((x) => x.name.includes(text) || text.includes(x.name))
  if (fuzzy) return { cid: fuzzy.id, name: fuzzy.name, cmd: null }

  return null
}

// ---------------------------------------------------------------- 作品同步
/**
 * 同步某个收藏夹
 * @param {string} cid 收藏夹 id
 * @param {{full?:boolean, maxPages?:number}} opts full=全量重建列表
 */
export async function syncCollection (cid, opts = {}) {
  cid = String(cid)
  const { full = false, maxPages = 0 } = opts
  const running = state.loading.get(cid)
  if (running) {
    if (!full || running.full) return running.promise
    await running.promise.catch(() => {})
  }
  const task = { full, promise: null }
  task.promise = doSync(cid, { full, maxPages }).finally(() => state.loading.delete(cid))
  state.loading.set(cid, task)
  return task.promise
}

/** 真正干活的同步：翻页 → 去重 → 更新缓存 */
async function doSync (cid, { full, maxPages }) {
  const cfg = Config.getAll()
  const entry = getEntry(cid)
  const known = full ? new Map() : entry.byId
  const fresh = []
  let cursor = 0
  let pages = 0
  let scanned = 0
  let reachedEnd = false
  let total = entry.total
  const incremental = !full && entry.items.length > 0
  const cap = maxPages || (incremental ? Math.min(cfg.maxPages, 5) : cfg.maxPages)

  while (pages < cap) {
    const data = await apiGet(API.videos, { collects_id: cid, cursor, count: cfg.pageSize })
    if (Number(data.total_number)) total = Number(data.total_number)
    const list = Array.isArray(data.aweme_list) ? data.aweme_list : null
    if (!list) throw new DouyinError('收藏夹作品列表为空，Cookie 可能已失效', 'no_login')

    let newInPage = 0
    for (const raw of list) {
      const item = cleanItem(raw, cfg.maxImages)
      if (!item) continue
      if (known.has(item.id)) continue
      known.set(item.id, item)
      fresh.push(item)
      newInPage++
    }
    scanned += list.length
    pages++
    if (!list.length || !data.has_more) { reachedEnd = true; break }
    const next = Number(data.cursor) || 0
    if (!next || next === cursor) { reachedEnd = true; break }
    cursor = next
    // 增量：整页都是旧的，说明新作品已经看完
    if (incremental && list.length && newInPage === 0) break
  }

  if (full) {
    entry.items = fresh
    entry.byId = known
    if (reachedEnd) entry.fullAt = Date.now()
  } else {
    entry.items = fresh.concat(entry.items)
    for (const item of fresh) entry.byId.set(item.id, item)
  }
  entry.videoCount = entry.items.filter((x) => x.type === 'video').length
  entry.imageCount = entry.items.filter((x) => x.type === 'image').length
  // 作品列表接口不返回总数，退回收藏夹列表里的数字
  if (!total) {
    const collection = collectionsCache.list.find((x) => x.id === cid)
    if (collection) total = collection.total
  }
  if (!entry.name) {
    const collection = collectionsCache.list.find((x) => x.id === cid)
    if (collection) entry.name = collection.name
  }
  entry.total = total
  entry.updatedAt = Date.now()

  if (entry.items.length) {
    log.info(`「${entry.name || cid}」同步完成：新增 ${fresh.length}，缓存 视频 ${entry.videoCount} / 图集 ${entry.imageCount}${total ? `（共 ${total}）` : ''}`)
  }
  saveStateSoon()
  writeSnapshot()
  return {
    cid,
    added: fresh.length,
    scanned,
    pages,
    total,
    videos: entry.videoCount,
    images: entry.imageCount,
    cached: entry.items.length,
    reachedEnd
  }
}

/** 已缓存的作品数（不触发网络；不传 cid 返回汇总） */
export function getCachedStats (cid) {
  loadState()
  if (cid) {
    const entry = getEntry(cid)
    return { total: entry.items.length, videos: entry.videoCount, images: entry.imageCount, updatedAt: entry.updatedAt }
  }
  const list = [...state.entries.values()]
  return {
    collections: list.length,
    total: list.reduce((sum, x) => sum + x.items.length, 0),
    videos: list.reduce((sum, x) => sum + x.videoCount, 0),
    images: list.reduce((sum, x) => sum + x.imageCount, 0)
  }
}

/**
 * 清空本地缓存
 * @param {string} [cid] 只清某个收藏夹，留空=全清
 */
export function clearCache (cid) {
  loadState()
  if (cid) {
    state.entries.delete(String(cid))
    state.recent.delete(String(cid))
  } else {
    state.entries.clear()
    state.recent.clear()
  }
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  flushState()
  writeSnapshot()
  log.info(cid ? `已清空收藏夹 ${cid} 的缓存` : '已清空全部缓存')
}

/**
 * 取某收藏夹的作品列表
 * 没缓存先抓两页保证能秒回，再后台补全
 */
export async function getItems (cid) {
  const entry = getEntry(cid)
  if (!entry.items.length) {
    await syncCollection(cid, { full: true, maxPages: 2 })
    if (!entry.items.length) await syncCollection(cid, { full: true })
    if (entry.items.length && !entry.fullAt) {
      syncCollection(cid, { full: true }).catch((e) => log.warn('后台补全失败：' + e.message))
    }
    if (!entry.items.length) {
      throw new DouyinError('这个收藏夹里没有可用作品（可能都已删除）', 'empty')
    }
  }
  return entry.items
}

/**
 * 随机挑一条作品
 * @param {string} cid 收藏夹 id
 * @param {{type?:'auto'|'video'|'image', exclude?:string[]}} opts
 */
export async function pickRandom (cid, opts = {}) {
  const cfg = Config.getAll()
  const entry = getEntry(cid)
  const items = await getItems(cid)
  const type = opts.type && opts.type !== 'auto' ? opts.type : 'auto'
  const recent = state.recent.get(String(cid)) || []
  const exclude = new Set([...(opts.exclude || [])].map(String))

  // 先按类型、大小、排除项过滤
  const usable = (item) => !exclude.has(item.id) && !entry.oversize.has(item.id)
  let pool = items.filter(usable)
  if (type !== 'auto') pool = pool.filter((item) => item.type === type)

  // 再避开最近发过的
  if (cfg.recentSkip > 0 && recent.length && pool.length > recent.length + 1) {
    pool = pool.filter((item) => !recent.includes(item.id))
  }
  if (!pool.length) {
    pool = items.filter(usable)
    if (type !== 'auto') {
      const names = { video: '视频', image: '图集' }
      throw new DouyinError(`这个收藏夹里没有可发的${names[type]}`, 'empty')
    }
  }
  if (!pool.length) pool = items

  const item = pool[Math.floor(Math.random() * pool.length)]
  const next = [item.id, ...recent.filter((id) => id !== item.id)].slice(0, Math.max(cfg.recentSkip, 1))
  state.recent.set(String(cid), next)
  saveStateSoon()

  return {
    item,
    total: items.length,
    videos: entry.videoCount,
    images: entry.imageCount,
    pool: pool.length
  }
}

/** 记下体积超限的作品，以后不再随机到 */
export function markOversize (cid, id) {
  const entry = getEntry(cid)
  entry.oversize.add(String(id))
  saveStateSoon()
}

/**
 * 视频直链可能过期，重新拿一份
 * 依次尝试：详情接口 → 翻页定位 → 全量重同步
 */
export async function refreshItem (cid, itemId) {
  cid = String(cid)
  const entry = getEntry(cid)

  const upsert = (item) => {
    if (!item) return null
    const index = entry.items.findIndex((x) => x.id === item.id)
    if (index >= 0) entry.items[index] = item
    entry.byId.set(item.id, item)
    saveStateSoon()
    return item
  }

  // 1. 详情接口最直接
  try {
    const data = await apiGet(API.detail, { aweme_id: itemId })
    const raw = data.aweme_detail || (Array.isArray(data.aweme_list) ? data.aweme_list[0] : null)
    const item = cleanItem(raw, Config.getAll().maxImages)
    if (item && (item.urls.length || item.images.length)) return upsert(item)
  } catch (e) {
    log.debug('取作品详情失败：' + e.message)
  }

  // 2. 按页扫描定位
  try {
    let cursor = 0
    for (let page = 0; page < 20; page++) {
      const data = await apiGet(API.videos, { collects_id: cid, cursor, count: 20 })
      const list = Array.isArray(data.aweme_list) ? data.aweme_list : []
      const hit = list.find((x) => String(x.aweme_id_str || x.aweme_id) === String(itemId))
      const item = hit && cleanItem(hit, Config.getAll().maxImages)
      if (item && (item.urls.length || item.images.length)) return upsert(item)
      if (!data.has_more) break
      const next = Number(data.cursor) || 0
      if (!next || next === cursor) break
      cursor = next
    }
  } catch (e) {
    log.debug('翻页找作品失败：' + e.message)
  }

  // 3. 全量重同步后再找
  try {
    await syncCollection(cid, { full: true })
    return entry.byId.get(String(itemId)) || null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 刷新
/** 把命令解析成去重的收藏夹列表 */
async function listTargets () {
  const cfg = Config.getAll()
  const commands = await getEffectiveCommands(true)
  const targets = []
  const seen = new Set()
  for (const cmd of commands) {
    if (!cmd.collectionId || seen.has(cmd.collectionId)) continue
    seen.add(cmd.collectionId)
    targets.push({ cid: cmd.collectionId, name: cmd.name })
  }
  const missing = commands.filter((x) => !x.collectionId).map((x) => x.name)
  if (missing.length) log.warn('配置的收藏夹不存在：' + missing.join('、'))
  if (!targets.length && !cfg.commands.length) log.warn('没有可用的收藏夹，检查 Cookie 或收藏夹是否为空')
  return targets
}

/**
 * 批量刷新
 * @param {boolean|'auto'} mode true=全量，false=增量，'auto'=按过期情况自动
 */
async function refreshAll (mode = 'auto') {
  if (refreshing) return []
  refreshing = true
  const out = []
  try {
    const cfg = Config.getAll()
    const targets = await listTargets()
    for (const target of targets) {
      try {
        const entry = getEntry(target.cid)
        const full = mode === 'auto'
          ? (!entry.items.length || !entry.fullAt || Date.now() - entry.fullAt > cfg.fullRefreshMs)
          : !!mode
        const result = await syncCollection(target.cid, { full })
        entry.name = entry.name || target.name
        out.push({ name: target.name, ...result, full })
      } catch (e) {
        log.warn(`刷新「${target.name}」失败：${e.message}`)
        out.push({ name: target.name, error: e.message })
      }
    }
    if (out.length) {
      log.info('定时刷新完成：' + out.map((x) => `${x.name}${x.error ? '失败' : '+' + (x.added || 0)}`).join(' '))
    }
  } finally {
    refreshing = false
  }
  return out
}

/** 清理临时目录里的旧文件 */
function cleanTmp () {
  try {
    const now = Date.now()
    for (const name of fs.readdirSync(TMP_DIR)) {
      const file = path.join(TMP_DIR, name)
      try {
        if (fs.statSync(file).isFile() && now - fs.statSync(file).mtimeMs > 2 * 3600 * 1000) fs.rmSync(file, { force: true })
      } catch {}
    }
  } catch {}
}

let started = false

/** 插件启动：载缓存、补签名环境、开定时刷新 */
export async function start () {
  if (started || globalThis.__DYLOVE_STARTED__) return
  started = true
  ensureDirs()
  loadState()
  cleanTmp()

  const cfg = Config.getAll()
  const ck = Config.getCookie()
  if (!ck.text) {
    started = false
    log.warn('还没配置 Cookie：填 config/config/config.yaml 的 cookie，或写入 config/cookie.txt')
    return
  }
  globalThis.__DYLOVE_STARTED__ = true
  if (!hasLoginCookie(ck.text)) log.warn('Cookie 里没有 sessionid，可能没登录')

  // 环境缺失/换 cookie：后台补齐，不阻塞加载
  if (cfg.autoExportEnv) {
    setTimeout(() => {
      ensureEnv({ cookie: ck.text }).catch((e) => log.warn('签名环境准备失败：' + e.message))
    }, 1500).unref?.()
  }

  // 首次预热：缓存为空或直链过期就全量
  setTimeout(() => {
    refreshAll('auto').catch((e) => log.warn('首次预热失败：' + e.message))
  }, 5000).unref?.()

  const inc = setInterval(() => refreshAll(false).catch(() => {}), cfg.refreshMs)
  if (inc.unref) inc.unref()
  const full = setInterval(() => refreshAll(true).catch(() => {}), cfg.fullRefreshMs)
  if (full.unref) full.unref()

  log.info(`已启动：${cfg.refreshMs / 60000} 分钟增量刷新 / ${cfg.fullRefreshMs / 3600000} 小时全量校准`)
}

/**
 * 手动刷新（供 #抖音更新）
 * @param {string} [target] 收藏夹名/命令，留空=全部
 */
export async function refreshCommands (target) {
  if (target) {
    const hit = await resolveTarget(target)
    if (!hit) throw new DouyinError(`没有找到「${target}」对应的收藏夹`, 'not_found')
    const result = await syncCollection(hit.cid, { full: true })
    const entry = getEntry(hit.cid)
    entry.name = entry.name || hit.name
    saveStateSoon()
    return [{ name: hit.name, ...result }]
  }
  return refreshAll(true)
}

/** 状态信息（供 #抖音状态 / #抖音收藏） */
export async function statusInfo () {
  const cfg = Config.getAll()
  const ck = Config.getCookie()
  loadState()
  const env = envSummary()

  let collections = []
  let commands = []
  let error = ''
  try {
    collections = await getCollections(true)
    commands = await getEffectiveCommands(true)
  } catch (e) {
    error = e.message
  }

  const items = collections.map((collection) => {
    const entry = state.entries.get(collection.id)
    return {
      id: collection.id,
      name: collection.name,
      total: collection.total,
      cached: entry ? entry.items.length : 0,
      videos: entry ? entry.videoCount : 0,
      images: entry ? entry.imageCount : 0,
      updatedAt: entry ? entry.updatedAt : 0
    }
  })

  return {
    cookieSource: ck.source,
    cookieLength: ck.text.length,
    loggedIn: hasLoginCookie(ck.text),
    env,
    collections: items,
    commands: commands.map((x) => ({ cmd: x.cmd, name: x.name, type: x.type, resolved: x.resolved, auto: x.auto })),
    accountId: env.userId || '',
    error
  }
}

export const _debug = { apiGet, API, getEntry, cleanItem }

export { state as _state }
