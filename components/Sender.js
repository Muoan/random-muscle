/**
 * 消息组装与发送
 *
 * 视频用 segment.video，图集用 segment.image 分批发；
 * 万一当前适配器不支持某个段，会退回普通对象格式再试一次。
 */
import { log } from './logger.js'

/** 取 Yunzai 注入的 segment 工具，取不到就用普通对象 */
function seg () {
  return globalThis.segment || null
}

/** 数字友好显示：12345 → 1.2万 */
export function shortNumber (value) {
  const n = Number(value) || 0
  if (n >= 10000) return (n / 10000).toFixed(1) + '万'
  return String(n)
}

/** 作品说明文字 */
export function captionOf (item, opts = {}) {
  const lines = []
  lines.push(item.type === 'image' ? `🖼 ${item.desc || '无标题'}` : `🎬 ${item.desc || '无标题'}`)
  lines.push(`👤 ${item.author || '未知作者'}  ❤️ ${shortNumber(item.digg)}  💬 ${shortNumber(item.comment)}`)
  if (item.type === 'image' && item.images && item.images.length) {
    lines.push(`🖼 共 ${opts.imageCount || item.images.length} 张`)
  }
  if (opts.showLink !== false) lines.push(`🔗 https://www.douyin.com/video/${item.id}`)
  return lines.join('\n')
}

/** 视频消息段 */
export function videoSegment (file) {
  const segment = seg()
  if (segment && typeof segment.video === 'function') {
    try { return segment.video(file) } catch {}
  }
  return { type: 'video', file }
}

/** 图片消息段 */
export function imageSegment (file) {
  const segment = seg()
  if (segment && typeof segment.image === 'function') {
    try { return segment.image(file) } catch {}
  }
  return { type: 'image', file }
}

/**
 * 发视频
 * @returns {Promise<boolean>} 是否发送成功
 */
export async function sendVideo (e, files, caption) {
  const file = Array.isArray(files) ? files[0] : files
  const tries = [
    [videoSegment(file), caption],
    [{ type: 'video', file: 'file://' + file }, caption]
  ]
  for (const message of tries) {
    try {
      await e.reply(message)
      return true
    } catch (err) {
      log.warn('发送视频失败：' + err.message)
    }
  }
  return false
}

/**
 * 发图集（按 batchSize 分批，说明文字跟在第一批后面）
 * @returns {Promise<boolean>} 是否至少发出去一批
 */
export async function sendImages (e, files, caption, batchSize = 9) {
  let sent = false
  for (let i = 0; i < files.length; i += batchSize) {
    const batch = files.slice(i, i + batchSize)
    const message = batch.map((file) => imageSegment(file))
    if (i === 0 && caption) message.push(caption)
    try {
      await e.reply(message)
      sent = true
    } catch (err) {
      log.warn('批量发图失败，改成逐张发：' + err.message)
      for (const file of batch) {
        try {
          await e.reply([imageSegment(file)])
          sent = true
        } catch (e2) {
          log.warn('单张图片发送失败：' + e2.message)
        }
      }
    }
  }
  return sent
}

/** 按作品类型发送 */
export async function sendItem (e, item, files, opts = {}) {
  const caption = captionOf(item, { imageCount: files.length, showLink: opts.showLink })
  if (item.type === 'image') return sendImages(e, files, caption, opts.batchSize)
  return sendVideo(e, files, caption)
}
