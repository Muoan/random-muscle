// 抖音合集核心逻辑
// 签名：a_bogus + secsdk 三件套
import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import { execFile } from 'node:child_process'
import { URL, fileURLToPath } from 'node:url'
import cfg from '../config/default.js'

const ROOT = path.dirname(fileURLToPath(import.meta.url)) + '/..'
const LIB = path.join(ROOT, 'lib', 'runtime')
const ENV_JSON = path.join(ROOT, 'lib', 'reverse', 'websign_env.json')

// ---------- 命令配置 ----------
export function getCommands () {
  return cfg.commands || []
}

async function resolveCid (cmd) {
  const list = getCommands()
  const hit = list.find((c) => c.cmd === cmd || c.name === cmd)
  if (hit && hit.collectionId) return { cid: String(hit.collectionId), cmd: hit }
  const name = (hit && hit.name) || cmd
  const cols = await getCollections()
  const t = cols.find((c) => c.name === name)
  if (!t) throw new Error('未找到合集「' + name + '」，请检查 cookie/账号')
  return { cid: t.collects_id, cmd: hit || { cmd, name } }
}

// ---------- 签名 ----------
function runNode (script, payload) {
  return new Promise((resolve) => {
    execFile('node', [path.join(LIB, script), JSON.stringify(payload)], { cwd: ROOT, timeout: 30000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve(null)
        const m = String(stdout).match(/__SIGN_RESULT__(\{.*\})/) || String(stdout).match(/__WEBSIGN_RESULT__(\{.*\})/)
        try { resolve(m ? JSON.parse(m[1]) : null) } catch { resolve(null) }
      })
  })
}

const getABogus = (url) => runNode('sign_cli.js', { url, uifid: '', method: 'GET', body: '' })
const getWebSign = (url) => runNode('sign_websign.js', { url })

// ---------- 请求 ----------
let cookieCache = { text: '', mtime: 0 }
export function getCookie () {
  try {
    if (cfg.cookie) {
      const text = String(cfg.cookie).trim()
      if (text !== cookieCache.text) {
        cookieCache = { text, mtime: 0 }
        syncEnv(text)
      }
      return cookieCache.text
    }
    const st = fs.statSync(cfg.cookieFile)
    if (st.mtimeMs !== cookieCache.mtime) {
      const text = fs.readFileSync(cfg.cookieFile, 'utf8').trim()
      cookieCache = { text, mtime: st.mtimeMs }
      syncEnv(text)
    }
  } catch {}
  return cookieCache.text
}

function syncEnv (text) {
  try {
    const env = JSON.parse(fs.readFileSync(ENV_JSON, 'utf8'))
    if (env.cookie !== text) { env.cookie = text; fs.writeFileSync(ENV_JSON, JSON.stringify(env, null, 1)) }
  } catch {}
}

function baseParams (extra) {
  const p = {
    device_platform: 'webapp', aid: '6383', channel: 'channel_pc_web',
    update_version_code: '170400', pc_client_type: 1, pc_libra_divert: 'Linux',
    support_h265: 1, support_dash: 0, cpu_core_num: 4,
    version_code: '170400', version_name: '17.4.0',
    cookie_enabled: 'true', screen_width: 1920, screen_height: 1080,
    browser_language: 'zh-CN', browser_platform: 'Linux x86_64',
    browser_name: 'Chrome', browser_version: '126.0.0.0',
    browser_online: 'true', engine_name: 'Blink', engine_version: '126.0.0.0',
    os_name: 'Windows', os_version: '10', device_memory: 8, platform: 'PC',
    downlink: 10, effective_type: '4g', round_trip_time: 50,
    webid: cfg.webid
  }
  return Object.assign(p, extra || {})
}

async function buildSignedUrl (apiPath, params) {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) qs.append(k, String(v))
  const base = 'https://www.douyin.com' + apiPath + '?' + qs.toString()
  const abRes = await getABogus(base)
  if (!abRes || !abRes.ok || !abRes.a_bogus) throw new Error('a_bogus 签名失败: ' + ((abRes && abRes.error) || 'unknown'))
  const ws = await getWebSign(base + '&a_bogus=' + encodeURIComponent(abRes.a_bogus))
  if (!ws || !ws.ok || !ws.signed_url) throw new Error('secsdk 签名失败: ' + ((ws && ws.error) || 'unknown'))
  return ws.signed_url
}

function dyFetch (apiPath, params) {
  return buildSignedUrl(apiPath, params).then((url) => {
    return new Promise((resolve, reject) => {
      const u = new URL(url)
      const req = https.request({
        hostname: u.hostname, port: 443, path: u.pathname + u.search, method: 'GET',
        headers: {
          'User-Agent': cfg.ua, Referer: cfg.referer,
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'zh-CN,zh;q=0.9',
          Cookie: getCookie()
        }
      }, (res) => {
        let buf = ''
        res.on('data', (c) => { buf += c })
        res.on('end', () => resolve({ status: res.statusCode, text: buf }))
      })
      req.on('error', reject)
      req.setTimeout(20000, () => req.destroy(new Error('timeout')))
      req.end()
    })
  })
}

// ---------- 数据整理 ----------
function cleanVideo (v) {
  const author = v.author || {}
  const stat = v.statistics || {}
  const play = (v.video && v.video.play_addr && v.video.play_addr.url_list) || []
  const cover = (v.video && (v.video.cover || v.video.origin_cover)) || {}
  return {
    aweme_id: String(v.aweme_id_str || v.aweme_id || ''),
    desc: v.desc || '',
    create_time: v.create_time || 0,
    duration: v.duration || 0,
    is_image: !!((v.images || []).length),
    author: { nickname: author.nickname || '', unique_id: author.unique_id || '', avatar: ((author.avatar_larger || {}).url_list || [''])[0] },
    cover: (cover.url_list || [''])[0],
    video_url: play[0] || '',
    video_urls: play,
    statistics: { digg_count: stat.digg_count || 0, comment_count: stat.comment_count || 0, collect_count: stat.collect_count || 0, share_count: stat.share_count || 0 },
    share_url: 'https://www.douyin.com/video/' + String(v.aweme_id_str || v.aweme_id || '')
  }
}

function cleanCollection (c) {
  return {
    collects_id: String(c.collects_id_str || c.collects_id || ''),
    name: c.collects_name || '',
    total: c.total_number || 0,
    cover: (((c.collects_cover || {}).url_list) || [''])[0],
    create_time: c.create_time || 0,
    last_collect_time: c.last_collect_time || 0
  }
}

// ---------- 业务（按合集独立缓存） ----------
const caches = new Map()

// 收藏夹列表缓存
let colsCache = null
let colsLoading = false

async function getCollections (force) {
  if (colsCache && !force) return colsCache
  if (colsLoading) {
    while (colsLoading) await new Promise((r) => setTimeout(r, 500))
    return colsCache
  }
  colsLoading = true
  try {
    colsCache = await fetchCollections()
    return colsCache
  } finally { colsLoading = false }
}

function fetchCollections () {
  return dyFetch('/aweme/v1/web/collects/list/', baseParams({ cursor: 0, count: 50 })).then((r) => {
    let d; try { d = JSON.parse(r.text) } catch { throw new Error('抖音返回非 JSON: HTTP ' + r.status) }
    if (d.status_code !== 0) throw new Error('抖音接口错误 status_code=' + d.status_code + ' ' + (d.status_msg || ''))
    return (d.collects_list || []).map(cleanCollection)
  })
}

function cacheOf (cid) {
  if (!caches.has(cid)) caches.set(cid, { list: null, loading: false })
  return caches.get(cid)
}

async function ensureAllVideos (cid) {
  const c = cacheOf(cid)
  if (c.list) return c.list
  if (c.loading) {
    while (c.loading) await new Promise((r) => setTimeout(r, 500))
    return c.list
  }
  c.loading = true
  try { c.list = await getAllVideos(cid) } finally { c.loading = false }
  return c.list
}

async function refreshAllVideos () {
  const results = []
  // 刷新收藏夹列表（个数）
  try {
    const cols = await getCollections(true)
    results.push('收藏夹:' + cols.length + '个')
  } catch (e) {
    results.push('收藏夹:FAIL(' + e.message + ')')
  }
  // 刷新各命令对应合集（含按 name 自动查找的）
  for (const c of getCommands()) {
    try {
      let cid = c.collectionId
      if (!cid) {
        const cols = await getCollections()
        const t = cols.find((x) => x.name === c.name)
        if (!t) { results.push((c.name || c.cmd) + ':未找到'); continue }
        cid = t.collects_id
      }
      const l = await ensureAllVideos(String(cid))
      results.push((c.name || c.cmd) + ':' + (l ? l.length : 0))
    } catch (e) {
      results.push((c.name || c.cmd) + ':FAIL(' + e.message + ')')
    }
  }
  console.log('[DYlove-Plugin] 全量缓存已刷新: ' + results.join(' '))
  return results
}



function getCollectionVideos (collectsId, cursor, count) {
  return dyFetch('/aweme/v1/web/collects/video/list/', baseParams({ collects_id: String(collectsId), cursor: cursor || 0, count: count || cfg.pageSize })).then((r) => {
    let d; try { d = JSON.parse(r.text) } catch { throw new Error('抖音返回非 JSON: HTTP ' + r.status) }
    if (d.status_code !== 0) throw new Error('抖音接口错误 status_code=' + d.status_code + ' ' + (d.status_msg || ''))
    return {
      list: (d.aweme_list || []).map(cleanVideo).filter((x) => x && x.video_url && !x.is_image),
      cursor: d.cursor || 0,
      has_more: !!d.has_more
    }
  })
}

async function getAllVideos (collectsId, maxPages) {
  const out = []
  let cursor = 0
  const cap = maxPages || 200
  for (let i = 0; i < cap; i++) {
    const page = await getCollectionVideos(collectsId, cursor, 20)
    out.push(...page.list)
    if (!page.has_more) break
    cursor = page.cursor
  }
  return out
}

// ---------- 对外 ----------
export function getCollectionInfo () {
  return getCollections().then((cols) => ({ collections: cols }))
}

export async function randomVideo (cmd) {
  const { cid, cmd: conf } = await resolveCid(cmd)
  const list = await ensureAllVideos(cid)
  if (!list || !list.length) throw new Error('全量缓存为空，请稍后再试')
  return {
    collects_id: cid,
    command: (conf && conf.name) || cmd,
    cache_total: list.length,
    video: list[Math.floor(Math.random() * list.length)]
  }
}

export async function allVideos (cmd) {
  const { cid } = await resolveCid(cmd)
  const list = await ensureAllVideos(cid)
  return { collects_id: cid, total: list ? list.length : 0, list: list || [] }
}

// 强制刷新合集
export async function refreshCollection (cid) {
  const c = cacheOf(String(cid))
  c.loading = true
  try {
    c.list = await getAllVideos(String(cid))
    return c.list
  } finally { c.loading = false }
}

// 加载时后台预热 + 定时刷新
setTimeout(refreshAllVideos, 3000).unref()
setInterval(refreshAllVideos, cfg.refreshMs).unref()

export { refreshAllVideos }
