import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const name = path.basename(__dirname)
const start = Date.now()
let success = 0
let failed = 0

const apps = {}

try {
  const files = []
  function walk (dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else if (entry.name.endsWith('.js')) files.push(p)
    }
  }
  walk(path.join(__dirname, 'apps'))

  await Promise.all(files.map(async (file) => {
    try {
      const mod = await import(pathToFileURL(file).href)
      const key = path.basename(file, '.js')
      apps[key] = mod.default || mod[Object.keys(mod)[0]]
      success++
    } catch (err) {
      logger.error(`[${name}] 载入 ${path.basename(file)} 错误：`, err)
      failed++
    }
  }))
} catch (err) {
  logger.error(`[${name}] 载入插件时发生错误`, err)
}

const line = '-'.repeat(30)
logger.info(line)
logger.info(`${name} 加载完成`)
logger.info(`成功: ${success} 个`)
logger.info(failed > 0 ? `失败: ${failed}` : '没有失败')
logger.info(`✅ 总耗时: ${Date.now() - start} ms`)
logger.info(line)

export { apps }
