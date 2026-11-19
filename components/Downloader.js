/**
 * 下载与转码
 *
 * 视频：抖音大多是 HEVC，QQ 播不了，探测后转 H.264（720p 以内不缩放）。
 * 图集：抖音给的是 webp，转成 jpg 再发，兼容性最好。
 * 直链会过期：视频失败会自动重新取一次链接，图集链接有效期很长（约一个月）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { TMP_DIR, ensureDirs } from './paths.js'
import Config from './Config.js'
import { refreshItem, DouyinError } from './Douyin.js'
import { log } from './logger.js'

const execFileP = promisify(execFile)

/** 下载请求头 */
function headers (cfg, cookie) {
  return {
    'User-Agent': cfg.ua,
    Referer: 'https://www.douyin.com/',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    ...(cookie ? { Cookie: cookie } : {})
  }
}

/** 单个文件下载（带大小上限与失败清理） */
async function fetchToFile (url, dest, hdrs, maxBytes) {
  try {
    const res = await fetch(url, { headers: hdrs, signal: AbortSignal.timeout(180000) })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    const length = Number(res.headers.get('content-length') || 0)
    if (length && length > maxBytes) {
      throw new DouyinError(`文件太大（${(length / 1024 / 1024).toFixed(1)}MB），超过 ${(maxBytes / 1024 / 1024).toFixed(0)}MB 上限`, 'too_large')
    }
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest))
    const size = fs.statSync(dest).size
    if (size < 1024) throw new Error('文件不完整')
    if (size > maxBytes) throw new DouyinError('文件超过大小上限', 'too_large')
    return size
  } catch (e) {
    try { fs.rmSync(dest, { force: true }) } catch {}
    throw e
  }
}

/** 探测视频编码与高度 */
async function probeVideo (file) {
  try {
    const { stdout } = await execFileP('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,height',
      '-of', 'csv=p=0', file
    ], { timeout: 30000 })
    const [codec, height] = String(stdout).trim().split(',')
    return { codec: (codec || '').trim(), height: Number(height) || 0 }
  } catch (e) {
    if (e.code === 'ENOENT') log.warn('未安装 ffprobe，跳过编码检测')
    return null
  }
}

/** HEVC → H.264，顺带压到 720p 以内 */
async function transcodeVideo (file, height) {
  const tmp = file.replace(/\.mp4$/, '') + '.h264.mp4'
  const args = ['-y', '-i', file, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart']
  if (height > 720) args.push('-vf', 'scale=-2:720')
  args.push(tmp)
  try {
    await execFileP('ffmpeg', args, { timeout: 300000, maxBuffer: 4 * 1024 * 1024 })
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    if (e.code === 'ENOENT') {
      log.warn('未安装 ffmpeg，跳过转码，直接发原视频')
      return file
    }
    throw new DouyinError('视频转码失败：' + String(e.message || '').split('\n')[0], 'transcode')
  }
  fs.rmSync(file, { force: true })
  fs.renameSync(tmp, file)
  return file
}

/**
 * 下载一条视频
 * @param {object} item 作品
 * @param {{cfg:object, cid:string}} opts
 * @returns {Promise<{files:string[], size:number}>}
 */
export async function downloadVideo (item, opts = {}) {
  const cfg = opts.cfg || Config.getAll()
  const ck = Config.getCookie()
  const cid = String(opts.cid || '')
  const maxBytes = cfg.maxFileMB * 1024 * 1024

  ensureDirs()
  const dest = path.join(TMP_DIR, `${cid || 'x'}-${item.id}.mp4`)
  const hdrs = headers(cfg, ck.text)

  let urls = [...(item.urls || [])]
  let lastError = null
  let size = 0

  for (const url of urls) {
    try {
      size = await fetchToFile(url, dest, hdrs, maxBytes)
      break
    } catch (e) {
      lastError = e
      if (e.code === 'too_large') throw e
      log.warn('视频下载失败，换下一个地址：' + e.message)
    }
  }

  // 直链过期：重新取一次
  if (!size && cid) {
    log.info('视频直链失效，重新获取链接…')
    const fresh = await refreshItem(cid, item.id)
    urls = (fresh && fresh.urls) || []
    for (const url of urls) {
      try {
        size = await fetchToFile(url, dest, hdrs, maxBytes)
        break
      } catch (e) {
        lastError = e
        if (e.code === 'too_large') throw e
      }
    }
  }

  if (!size) throw new DouyinError('视频下载失败：' + ((lastError && lastError.message) || '没有可用地址'), 'download')

  if (cfg.transcode) {
    const info = await probeVideo(dest)
    if (info && (info.codec === 'hevc' || info.codec === 'h265')) {
      log.info(`检测到 HEVC，开始转码（${(size / 1024 / 1024).toFixed(1)}MB）…`)
      await transcodeVideo(dest, info.height)
      size = fs.statSync(dest).size
    }
  }

  return { files: [dest], size }
}

/** 把 webp 转成 jpg（顺带缩到 1440 宽以内），其他格式原样返回 */
async function normalizeImage (file) {
  try {
    const fd = fs.openSync(file, 'r')
    const head = Buffer.alloc(12)
    fs.readSync(fd, head, 0, 12, 0)
    fs.closeSync(fd)
    // RIFF....WEBP
    const isWebp = head.slice(0, 4).toString('ascii') === 'RIFF' && head.slice(8, 12).toString('ascii') === 'WEBP'
    if (!isWebp) return file
    const jpg = file.replace(/\.\w+$/, '') + '.jpg'
    await execFileP('ffmpeg', ['-y', '-i', file, '-vf', "scale='min(1440,iw)':-2", '-q:v', '3', jpg], { timeout: 60000 })
    fs.rmSync(file, { force: true })
    return jpg
  } catch (e) {
    if (e.code === 'ENOENT') log.warn('未安装 ffmpeg，webp 图片可能显示异常')
    return file
  }
}

/** 下载一张图片（先写临时文件，再按格式转码） */
async function downloadImage (url, dir, index, hdrs, maxBytes) {
  const raw = path.join(dir, `${String(index + 1).padStart(2, '0')}.img`)
  await fetchToFile(url, raw, hdrs, maxBytes)
  return normalizeImage(raw)
}

/**
 * 下载一条图集
 * @param {object} item 作品
 * @param {{cfg:object, cid:string}} opts
 * @returns {Promise<{files:string[], size:number}>}
 */
export async function downloadImages (item, opts = {}) {
  const cfg = opts.cfg || Config.getAll()
  const ck = Config.getCookie()
  const cid = String(opts.cid || '')
  const maxBytes = Math.min(cfg.maxFileMB, 30) * 1024 * 1024
  const hdrs = headers(cfg, ck.text)

  ensureDirs()
  const dir = path.join(TMP_DIR, `${cid || 'x'}-${item.id}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })

  const urls = [...(item.images || [])].slice(0, cfg.maxImages)
  if (!urls.length) throw new DouyinError('这条作品没有图片', 'empty')

  // 并发 4 张，失败的跳过
  const files = []
  const queue = urls.map((url, index) => ({ url, index }))
  const workers = new Array(Math.min(4, queue.length)).fill(0).map(async () => {
    while (queue.length) {
      const job = queue.shift()
      try {
        const file = await downloadImage(job.url, dir, job.index, hdrs, maxBytes)
        files[job.index] = file
      } catch (e) {
        log.warn(`第 ${job.index + 1} 张图片下载失败：${e.message}`)
      }
    }
  })
  await Promise.all(workers)

  const ok = files.filter(Boolean)
  if (!ok.length) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw new DouyinError('图集下载失败：图片链接可能已失效', 'download')
  }
  const size = ok.reduce((sum, file) => sum + (fs.existsSync(file) ? fs.statSync(file).size : 0), 0)
  return { files: ok, size }
}

/** 根据作品类型自动下载 */
export async function downloadItem (item, opts = {}) {
  return item.type === 'image' ? downloadImages(item, opts) : downloadVideo(item, opts)
}

/**
 * 用完延迟删除
 * @param {string|string[]} target 文件或目录
 */
export function scheduleCleanup (target, delay = 5 * 60 * 1000) {
  const list = Array.isArray(target) ? target : [target]
  const timer = setTimeout(() => {
    for (const item of list) {
      try {
        const stat = fs.statSync(item)
        if (stat.isDirectory()) fs.rmSync(item, { recursive: true, force: true })
        else fs.rmSync(item, { force: true })
      } catch {}
    }
  }, delay)
  if (timer.unref) timer.unref()
}

/** 从临时文件路径反推出图集目录 */
export function tempDirOf (files) {
  if (!files || !files.length) return ''
  return path.dirname(files[0])
}
