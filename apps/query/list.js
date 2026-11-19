/**
 * 查询类命令
 *
 *   #抖音收藏  看收藏夹、视频/图集数量、可用命令
 *   #抖音状态  看 Cookie、签名环境、缓存、自检
 *   #抖音帮助  用法说明
 */
import plugin from '../../../../lib/plugins/plugin.js'
import Config from '../../components/Config.js'
import { statusInfo, getEffectiveCommands } from '../../components/Douyin.js'
import { ensureEnv } from '../../components/Env.js'
import { signerSelfCheck } from '../../components/Signer.js'
import { formatTime, reportError } from '../../components/Errors.js'
import { log } from '../../components/logger.js'

/** 作品类型中文名 */
function typeName (type) {
  if (type === 'video') return '仅视频'
  if (type === 'image') return '仅图集'
  return '视频/图集'
}

export class DyloveQuery extends plugin {
  constructor () {
    super({
      name: 'DYlove:查询',
      dsc: '查看抖音收藏夹与运行状态',
      event: 'message',
      priority: 100,
      rule: [
        { reg: /^#?(抖音收藏|收藏夹|收藏列表|抖音列表|随机列表)$/, fnc: 'onList' },
        { reg: /^#?(抖音状态|收藏状态|抖音信息)$/, fnc: 'onStatus' },
        { reg: /^#?(抖音帮助|收藏帮助|随机帮助|抖音说明)$/, fnc: 'onHelp', log: false }
      ]
    })
  }

  /** 群白名单 */
  allowed (e) {
    const cfg = Config.getAll()
    if (!cfg.groups.length) return true
    const groupId = e.group_id ? String(e.group_id) : ''
    return !!groupId && cfg.groups.includes(groupId)
  }

  /** #抖音收藏 */
  async onList (e) {
    if (!this.allowed(e)) return false
    try {
      const info = await statusInfo()
      if (info.error) throw Object.assign(new Error(info.error), { code: 'api' })

      const lines = [`📚 抖音收藏夹（${info.collections.length} 个）`]
      let index = 0

      for (const collection of info.collections) {
        const command = info.commands.find((x) => x.collectionId === collection.id) ||
          info.commands.find((x) => x.name === collection.name && x.resolved)
        index++
        lines.push(`${index}. ${collection.name} · ${collection.total} 条`)
        if (collection.cached) {
          const typeText = command && command.type !== 'auto' ? `（${typeName(command.type)}）` : ''
          lines.push(`   已缓存 视频 ${collection.videos} / 图集 ${collection.images} · ${formatTime(collection.updatedAt)}更新${typeText}`)
        } else {
          lines.push('   还没统计，发送「#抖音更新」立即抓取')
        }
        if (command) lines.push(`   命令：#${command.cmd}`)
      }

      const missing = info.commands.filter((x) => !x.resolved)
      if (missing.length) {
        lines.push('', '⚠️ 配置里这些收藏夹不存在：' + missing.map((x) => x.name).join('、'))
      }
      lines.push('', '🎲 发命令即可随机一条；#抖音状态 看运行情况')
      await e.reply(lines.join('\n'))
      return true
    } catch (err) {
      await e.reply(reportError(err))
      return true
    }
  }

  /** #抖音状态 */
  async onStatus (e) {
    if (!this.allowed(e)) return false
    try {
      const cfg = Config.getAll()
      const cookie = Config.getCookie()

      // 环境不可用就顺手修一下，保证显示的是真实状态
      if (cookie.text) {
        try { await ensureEnv({ cookie: cookie.text }) } catch (err) { log.warn('签名环境修复失败：' + err.message) }
      }
      const info = await statusInfo()
      const env = info.env

      const totalCached = info.collections.reduce((sum, x) => sum + x.cached, 0)
      const totalVideo = info.collections.reduce((sum, x) => sum + x.videos, 0)
      const totalImage = info.collections.reduce((sum, x) => sum + x.images, 0)

      const lines = ['🩺 DYlove 运行状态']
      lines.push(`👤 账号：${info.accountId || (env.userId || '未知（Cookie 可能没登录）')}`)
      lines.push(`🍪 Cookie：${info.cookieSource || '未配置'}${info.loggedIn ? '（已登录）' : '（缺少 sessionid）'}`)

      if (env.healthy) {
        lines.push(`🔑 签名环境：正常（${formatTime(env.exportedAt)}导出，${env.source || '自动'}）`)
      } else {
        lines.push('🔑 签名环境：不可用，发送「#抖音登录」重建')
      }

      if (info.error) {
        lines.push(`⚠️ 抖音接口：${info.error}`)
      } else {
        lines.push(`📦 缓存：${info.collections.length} 个收藏夹 / ${totalCached} 个作品（视频 ${totalVideo} / 图集 ${totalImage}）`)
      }
      lines.push(`⏱ 刷新：${cfg.refreshMs / 60000} 分钟增量 / ${cfg.fullRefreshMs / 3600000} 小时全量`)
      lines.push(`🎛 默认类型：${typeName(cfg.defaultType)}`)

      const check = await signerSelfCheck()
      lines.push('', check.ok ? '✅ 签名自检通过' : `❌ 签名自检失败：${check.error}`)
      await e.reply(lines.join('\n'))
      return true
    } catch (err) {
      await e.reply(reportError(err))
      return true
    }
  }

  /** #抖音帮助 */
  async onHelp (e) {
    if (!this.allowed(e)) return false
    const commands = await getEffectiveCommands().catch(() => [])
    const usable = commands.filter((x) => x.resolved).map((x) => '#' + x.cmd)
    await e.reply([
      '📖 DYlove 使用说明',
      '',
      '🎲 随机作品：' + (usable.length ? usable.join('、') : '#随机<收藏夹名>'),
      '📚 收藏夹清单：#抖音收藏',
      '🩺 运行状态：#抖音状态',
      '🔄 立即刷新：#抖音更新（主人）',
      '🔑 重建签名：#抖音登录（主人）',
      '',
      '配置只需填 cookie：config/config/config.yaml',
      '命令按收藏夹名自动生成，新建收藏夹后无需改配置'
    ].join('\n'))
    return true
  }
}

export default DyloveQuery
