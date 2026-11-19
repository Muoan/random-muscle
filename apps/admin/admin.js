/**
 * 管理类命令（仅主人）
 *
 *   #抖音更新 [收藏夹]  立即全量刷新，顺便统计视频/图集数量
 *   #抖音登录           重新导出签名环境
 *   #抖音清缓存         清掉本地作品缓存
 */
import plugin from '../../../../lib/plugins/plugin.js'
import Config from '../../components/Config.js'
import { refreshCommands, clearCache, getCachedStats } from '../../components/Douyin.js'
import { ensureEnv } from '../../components/Env.js'
import { signerSelfCheck } from '../../components/Signer.js'
import { reportError } from '../../components/Errors.js'

export class DyloveAdmin extends plugin {
  constructor () {
    super({
      name: 'DYlove:管理',
      dsc: '刷新缓存、重建签名环境',
      event: 'message',
      priority: 100,
      rule: [
        { reg: /^#?(抖音更新|抖音刷新|收藏更新|收藏刷新)(?:[\s]+(.+))?$/, fnc: 'onRefresh', permission: 'master' },
        { reg: /^#?(抖音登录|抖音重载|抖音修复|收藏登录|收藏修复)$/, fnc: 'onLogin', permission: 'master' },
        { reg: /^#?(抖音清缓存|抖音清除缓存|清空抖音缓存)$/, fnc: 'onClear', permission: 'master' }
      ]
    })
  }

  /** #抖音更新 [收藏夹] */
  async onRefresh (e) {
    const match = String(e.msg || '').match(/^#?(?:抖音|收藏)(?:更新|刷新)(?:[\s]+(.+))?$/)
    const target = (match && match[1] ? match[1].trim() : '').replace(/^#?随机?/, '')
    await e.reply(target ? `🔄 开始全量刷新「${target}」…` : '🔄 开始全量刷新所有收藏夹，可能需要一两分钟…')

    try {
      const result = await refreshCommands(target)
      if (!result.length) {
        await e.reply('⚠️ 后台正在刷新中，稍后用「#抖音状态」查看结果')
        return true
      }
      const lines = ['✅ 刷新完成']
      for (const item of result) {
        if (item.error) {
          lines.push(`· ${item.name}：失败（${item.error}）`)
        } else {
          lines.push(`· ${item.name}：视频 ${item.videos} / 图集 ${item.images}，共 ${item.cached} 个作品（新增 ${item.added}，账号共 ${item.total} 条）`)
        }
      }
      await e.reply(lines.join('\n'))
      return true
    } catch (err) {
      await e.reply(reportError(err))
      return true
    }
  }

  /** #抖音登录：重建签名环境 */
  async onLogin (e) {
    const cookie = Config.getCookie()
    if (!cookie.text) return e.reply('❌ 还没配置 Cookie')
    await e.reply('🔑 正在重新导出签名环境（约 5~10 秒）…')
    try {
      const result = await ensureEnv({ cookie: cookie.text, force: true })
      const check = await signerSelfCheck()
      await e.reply([
        result.exported ? '✅ 签名环境已更新' : 'ℹ️ 已使用现有签名环境',
        check.ok ? '✅ 签名自检通过' : `❌ 签名自检失败：${check.error}`
      ].join('\n'))
      return true
    } catch (err) {
      await e.reply(reportError(err))
      return true
    }
  }

  /** #抖音清缓存 */
  async onClear (e) {
    try {
      const before = getCachedStats()
      clearCache()
      await e.reply(`🧹 已清空本地缓存（原来 ${before.total} 个作品），发送「#抖音更新」可重新抓取`)
      return true
    } catch (err) {
      await e.reply(reportError(err))
      return true
    }
  }
}

export default DyloveAdmin
