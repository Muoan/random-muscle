/**
 * 插件入口
 *
 * 逐个加载 apps 下的所有 js（支持子目录）：
 *   apps/random/random.js  → apps.random
 *   apps/query/list.js     → apps.list
 *   apps/admin/admin.js    → apps.admin
 *
 * 注意：业务文件里有顶层 await 时会被正常等待，
 * 单个文件报错不会影响其它文件加载。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const pluginName = path.basename(__dirname)
const startedAt = Date.now()

let success = 0
let failed = 0
const apps = {}

/** 递归找出 apps 下所有 js（下划线开头的跳过） */
function walk (dir, files = []) {
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return files
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, files)
    else if (entry.name.endsWith('.js') && !entry.name.startsWith('_')) files.push(full)
  }
  return files
}

try {
  const files = walk(path.join(__dirname, 'apps'))
  await Promise.all(files.map(async (file) => {
    try {
      const mod = await import(pathToFileURL(file).href)
      const key = path.basename(file, '.js')
      apps[key] = mod.default || mod[Object.keys(mod)[0]]
      success++
    } catch (err) {
      logger.error(`[${pluginName}] 载入 ${path.basename(file)} 失败：`, err)
      failed++
    }
  }))
} catch (err) {
  logger.error(`[${pluginName}] 载入插件时发生错误：`, err)
}

const line = '-'.repeat(30)
logger.info(line)
logger.info(`${pluginName} 加载完成`)
logger.info(`成功: ${success} 个${failed > 0 ? ` / 失败: ${failed}` : '，没有失败'}`)
logger.info(`✅ 总耗时: ${Date.now() - startedAt} ms`)
logger.info(line)

export { apps }
