import plugin from '../../../lib/plugins/plugin.js'
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Douyin } from '../components/index.js'

const execFileP = promisify(execFile)
const TMP = '/tmp/random-muscle'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'

export class randomMuscle extends plugin {
  constructor () {
    const cmds = Douyin.getCommands()
    const names = cmds.map((c) => c.cmd).join('|')
    super({
      name: '随机合集',
      dsc: '随机分享抖音收藏合集视频',
      event: 'message',
      priority: 100,
      rule: [
        { reg: new RegExp('^#?(' + names + ')$'), fnc: 'randomVideo' }
      ]
    })
    this.cmds = cmds
  }

  async randomVideo (e) {
    const msg = String(e.msg || '').replace(/^#/, '').trim()
    const conf = this.cmds.find((c) => c.cmd === msg) || { cmd: msg, name: msg }
    await e.reply('🎲 正在随机挑选' + (conf.name || '') + '视频...')
    let v
    let data = null
    try {
      data = await Douyin.randomVideo(msg)
      v = data.video
    } catch (err) {
      return e.reply('❌ 获取视频列表失败：' + err.message)
    }
    if (!v || !v.video_url) return e.reply('❌ 暂时没有可用视频，请稍后再试')
    try {
      const file = await this.downloadVideo(data.collects_id, v)
      const stat = v.statistics || {}
      const text = `🎬 ${v.desc || '无标题'}\n👤 ${(v.author && v.author.nickname) || ''}  ❤️ ${stat.digg_count || 0}`
      await e.reply([{ type: 'video', file }, text])
      setTimeout(() => { try { fs.rmSync(file, { force: true }) } catch {} }, 120000)
    } catch (err) {
      logger.error('随机合集', err)
      return e.reply(`❌ 视频下载失败：${err.message}\n🔗 ${v.share_url || ''}`)
    }
  }

  async downloadVideo (cid, v) {
    fs.mkdirSync(TMP, { recursive: true })
    const file = path.join(TMP, v.aweme_id + '.mp4')
    const buf = await this.fetchVideo(cid, v)
    if (!buf) throw new Error('下载失败 HTTP 403')
    if (buf.length > 80 * 1024 * 1024) throw new Error('视频超过 80MB')
    fs.writeFileSync(file, buf)
    await this.hevc2h264(file)
    return file
  }

  // 多源下载
  async fetchVideo (cid, v) {
    const urls = (v.video_urls && v.video_urls.length) ? v.video_urls : [v.video_url]
    for (const url of urls) {
      const buf = await this.tryFetch(url)
      if (buf) return buf
    }
    return this.fetchFresh(cid, v)
  }

  // 刷新重试
  async fetchFresh (cid, v) {
    try {
      const list = await Douyin.refreshCollection(cid)
      const hit = (list || []).find((x) => x.aweme_id === v.aweme_id)
      const urls = (hit && hit.video_urls) || []
      for (const url of urls) {
        const buf = await this.tryFetch(url)
        if (buf) return buf
      }
    } catch {}
    return null
  }

  // 单次下载
  async tryFetch (url) {
    try {
      const res = await fetch(url, { headers: this.dlHeaders(), signal: AbortSignal.timeout(60000) })
      if (!res.ok) return null
      const buf = Buffer.from(await res.arrayBuffer())
      return buf.length >= 1024 ? buf : null
    } catch { return null }
  }

  // 下载请求头
  dlHeaders () {
    const h = { 'User-Agent': UA, Referer: 'https://www.douyin.com/' }
    const c = Douyin.getCookie()
    if (c) h.Cookie = c
    return h
  }

  // 转码 hevc
  async hevc2h264 (file) {
    let codec = ''
    try {
      const { stdout } = await execFileP('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file])
      codec = String(stdout).trim()
    } catch {}
    if (codec !== 'hevc') return
    const tmp = file + '.h264.mp4'
    await execFileP('ffmpeg', ['-y', '-i', file, '-c:v', 'libx264', '-preset', 'fast', '-crf', '28', '-c:a', 'aac', '-movflags', '+faststart', tmp], { timeout: 240000 })
    fs.renameSync(tmp, file)
  }
}
