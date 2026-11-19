/**
 * 随机抖音收藏作品
 *
 * 命令：随机<收藏夹名>，例如 #随机肌肉男
 * 作品类型由配置 defaultType 或单条命令的 type 决定：
 *   auto  = 视频和图集都可能
 *   video = 只要视频
 *   image = 只要图集
 */
import plugin from '../../../../lib/plugins/plugin.js'
import Config, { hasLoginCookie } from '../../components/Config.js'
import {
  start,
  resolveTarget,
  pickRandom,
  markOversize,
  getEffectiveCommands,
  DouyinError
} from '../../components/Douyin.js'
import { downloadItem, scheduleCleanup, tempDirOf } from '../../components/Downloader.js'
import { sendItem } from '../../components/Sender.js'
import { reportError, friendlyError } from '../../components/Errors.js'
import { log } from '../../components/logger.js'
import { DyloveQuery } from '../query/list.js'

/** 每个群同时只处理一条，避免连点导致重复下载 */
const busy = new Set()

/** 同一条作品最多重试几次（体积超限会自动换一条） */
const MAX_ATTEMPTS = 3

export class DyloveRandom extends plugin {
  constructor () {
    super({
      name: 'DYlove:随机收藏',
      dsc: '随机分享抖音收藏夹的视频/图集',
      event: 'message',
      priority: 100,
      rule: [
        { reg: /^#?随机[\s\S]*$/, fnc: 'onRandom' }
      ]
    })
  }

  /** 群白名单（配置里不填 groups 就是不限制） */
  allowed (e) {
    const cfg = Config.getAll()
    if (!cfg.groups.length) return true
    const groupId = e.group_id ? String(e.group_id) : ''
    return !!groupId && cfg.groups.includes(groupId)
  }

  /** 处理「随机xx」 */
  async onRandom (e) {
    if (!this.allowed(e)) return false

    const raw = String(e.msg || '').trim().replace(/^#/, '')
    const arg = raw.slice(2).trim()

    // 不带收藏夹名：只有一个命令就直接用它，否则列出清单
    let target = ''
    if (!arg) {
      const commands = await getEffectiveCommands().catch(() => [])
      if (commands.length !== 1) return this.onListFallback(e)
      target = commands[0].cmd
    } else {
      target = '随机' + arg
    }

    let hit = null
    try {
      hit = await resolveTarget(target)
    } catch (err) {
      await e.reply(reportError(err))
      return true
    }
    // 不是本插件的收藏夹，交回给其它插件（例如 #随机图）
    if (!hit) return false

    const busyKey = String(e.group_id || e.user_id || 'private')
    if (busy.has(busyKey)) return e.reply('⏳ 上一条还在发送中，稍等一下～')
    busy.add(busyKey)

    try {
      const cfg = Config.getAll()
      const cookie = Config.getCookie()
      if (!cookie.text) throw new DouyinError('还没有配置抖音 Cookie', 'no_cookie')
      if (!hasLoginCookie(cookie.text)) throw new DouyinError('Cookie 不完整（缺少 sessionid）', 'no_login')

      const type = (hit.cmd && hit.cmd.type) || cfg.defaultType
      const typeText = type === 'video' ? '视频' : type === 'image' ? '图集' : '视频/图集'
      await e.reply(`🎲 正在从「${hit.name}」里随机挑一条${typeText}…`)

      // 抽到超大视频时自动换一条
      let result = null
      let item = null
      let lastError = null
      const tried = []
      for (let attempt = 0; attempt < MAX_ATTEMPTS && !result; attempt++) {
        const picked = await pickRandom(hit.cid, { type, exclude: tried })
        item = picked.item
        try {
          result = await downloadItem(item, { cfg, cid: hit.cid })
        } catch (err) {
          lastError = err
          if (err.code !== 'too_large') break
          markOversize(hit.cid, item.id)
          tried.push(item.id)
          log.info(`作品太大，换一条：${(item.desc || '').slice(0, 20)}`)
        }
      }

      if (!result) {
        const link = item ? `\n🔗 原作品：https://www.douyin.com/video/${item.id}` : ''
        await e.reply(`😵 下载失败：${(lastError && lastError.message) || '没有可用作品'}${link}`)
        return true
      }

      const ok = await sendItem(e, item, result.files, {
        showLink: cfg.sendLink,
        batchSize: cfg.imageBatch
      })
      scheduleCleanup(item.type === 'image' ? tempDirOf(result.files) : result.files)
      if (!ok) {
        await e.reply(`⚠️ 发送失败\n🔗 https://www.douyin.com/video/${item.id}`)
      }
      return true
    } catch (err) {
      await e.reply(reportError(err))
      return true
    } finally {
      busy.delete(busyKey)
    }
  }

  /** 兜底：直接借用查询插件的列表 */
  async onListFallback (e) {
    return new DyloveQuery().onList(e)
  }
}

/** 加载时启动后台任务 */
start().catch((e) => log.warn('启动失败：' + friendlyError(e)))
