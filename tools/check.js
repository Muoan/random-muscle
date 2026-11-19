#!/usr/bin/env node
/**
 * 命令行自检（不启动机器人也能验证）
 *
 *   node tools/check.js                     配置 / 签名 / 收藏夹 / 统计
 *   node tools/check.js --env               强制重建签名环境
 *   node tools/check.js --sync 肌肉男        全量同步某个收藏夹
 *   node tools/check.js --pick 肌肉男        随机挑一条看看
 *   node tools/check.js --download 肌肉男    下载一条（验证转码/图片转换）
 *   node tools/check.js --clear             清空本地缓存
 */
import fs from 'node:fs'
import path from 'node:path'
import Config from '../components/Config.js'
import * as Douyin from '../components/Douyin.js'
import { ensureEnv, envSummary } from '../components/Env.js'
import { signerSelfCheck } from '../components/Signer.js'
import { downloadItem } from '../components/Downloader.js'
import { formatTime } from '../components/Errors.js'
import { USER_CONFIG_FILE } from '../components/paths.js'

const argv = process.argv.slice(2)
const has = (name) => argv.includes('--' + name)
const value = (name) => {
  const index = argv.indexOf('--' + name)
  return index >= 0 ? argv[index + 1] : ''
}
const time = () => new Date().toISOString().slice(11, 19)

/** 找命令对应的收藏夹（支持「随机肌肉男」或「肌肉男」） */
async function resolve (name) {
  return Douyin.resolveTarget(name.startsWith('随机') ? name : '随机' + name)
}

async function main () {
  const cfg = Config.getAll(true)

  if (has('env')) {
    const cookie = Config.getCookie()
    console.log(`[${time()}] 强制导出签名环境…`)
    const result = await ensureEnv({ cookie: cookie.text, force: true })
    console.log(`[${time()}] 完成，账号 ${result.env.ssr_user_id}，来源 ${result.env._meta.source}`)
    return
  }

  if (has('clear')) {
    Douyin.clearCache()
    console.log('缓存已清空')
    return
  }

  console.log('=== 配置 ===')
  console.log('配置文件 :', USER_CONFIG_FILE)
  const cookie = Config.getCookie()
  console.log('Cookie   :', cookie.source || '(未配置)', `(${cookie.text.length} 字符)`)
  console.log('命令     :', cfg.commands.length ? cfg.commands.map((c) => c.cmd).join(', ') : '(自动生成)')
  console.log('默认类型 :', cfg.defaultType, '| 群限制:', cfg.groups.length ? cfg.groups.join(',') : '无')

  console.log('\n=== 签名环境 ===')
  const env = envSummary()
  console.log('文件     :', env.file, env.exists ? '' : '(不存在)')
  console.log('可用     :', env.healthy ? '是' : '否', '| 账号:', env.userId || '-')
  if (!env.healthy) {
    const result = await ensureEnv({ cookie: cookie.text })
    console.log('处理结果 :', result.exported ? '重新导出成功' : '使用现有环境')
  }

  console.log('\n=== 签名自检 ===')
  const check = await signerSelfCheck()
  console.log(check.ok ? '通过' : '失败：' + check.error)

  console.log('\n=== 收藏夹 ===')
  const collections = await Douyin.getCollections(true)
  for (const collection of collections) {
    const stats = Douyin.getCachedStats(collection.id)
    console.log(`· ${collection.name}  ${collection.total} 条  | 视频 ${stats.videos} / 图集 ${stats.images}  | 更新 ${formatTime(stats.updatedAt)}  id=${collection.id}`)
  }

  console.log('\n=== 命令 ===')
  const commands = await Douyin.getEffectiveCommands(true)
  for (const command of commands) {
    console.log(`· #${command.cmd} -> ${command.name} (${command.type}) ${command.resolved ? '' : '(收藏夹不存在)'}`)
  }

  const syncName = value('sync')
  if (syncName) {
    const hit = await resolve(syncName)
    if (!hit) throw new Error('找不到收藏夹：' + syncName)
    console.log(`\n=== 同步「${hit.name}」 ===`)
    const result = await Douyin.syncCollection(hit.cid, { full: true })
    console.log(`视频 ${result.videos} / 图集 ${result.images}，共 ${result.cached} 个作品（翻页 ${result.pages} 页，扫描 ${result.scanned} 条）`)
  }

  const pickName = value('pick')
  const downloadName = value('download')
  const target = pickName || downloadName
  if (target) {
    const hit = await resolve(target)
    if (!hit) throw new Error('找不到收藏夹：' + target)
    console.log(`\n=== 随机「${hit.name}」 ===`)
    const picked = await Douyin.pickRandom(hit.cid, { type: 'auto' })
    const item = picked.item
    console.log(`类型=${item.type} id=${item.id} 作者=${item.author} 点赞=${item.digg}`)
    console.log(`标题=${String(item.desc).slice(0, 60)}`)
    if (downloadName) {
      console.log('开始下载…')
      const result = await downloadItem(item, { cfg, cid: hit.cid })
      console.log(`完成：${result.files.length} 个文件，共 ${(result.size / 1024 / 1024).toFixed(1)}MB`)
      for (const file of result.files.slice(0, 5)) console.log('  ' + file)
      if (!has('keep')) {
        if (item.type === 'image') fs.rmSync(path.dirname(result.files[0]), { recursive: true, force: true })
        else fs.rmSync(result.files[0], { force: true })
      }
    }
  }

  console.log('\n完成')
}

main().then(() => process.exit(0)).catch((e) => {
  console.error('失败：', (e && e.stack) || e)
  process.exit(1)
})
