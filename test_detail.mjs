import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const execFileP = promisify(execFile)

// 直接构造签名请求，看原始返回
const out = await execFileP('node', ['-e', `
import('./components/douyin.js').then(async (m) => {
  const Douyin = m.Douyin
  // 用内部签名函数构造 detail 请求
  const qs = new URLSearchParams({ aweme_id: '7593400967799673226' })
  const base = 'https://www.douyin.com/aweme/v1/web/aweme/detail/?' + qs.toString()
  const abRes = await Douyin._testSign ? null : null
  console.log('skip')
})`], { cwd: process.cwd(), timeout: 60000, maxBuffer: 16*1024*1024 }).catch(e => console.log('ERR', e.message))
