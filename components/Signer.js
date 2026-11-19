/**
 * 抖音签名：a_bogus + x-secsdk-web-signature
 *
 * 签名模块会改写全局 process，为了不污染 Yunzai 主进程，放在子进程里跑，
 * 这里只负责调用、超时和结果解析。
 */
import path from 'node:path'
import { execFile } from 'node:child_process'
import { ROOT } from './paths.js'

const LIB = path.join(ROOT, 'lib', 'runtime')
const RESULT_RE = /__(?:SIGN|WEBSIGN)_RESULT__(\{[\s\S]*\})/

/** 跑签名子进程并解析带前缀的 JSON 输出 */
function run (script, payload, timeout = 60000) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(LIB, script), JSON.stringify(payload)], {
      cwd: ROOT,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true
    }, (err, stdout, stderr) => {
      const text = String(stdout || '')
      const match = text.match(RESULT_RE)
      if (match) {
        try { return resolve(JSON.parse(match[1])) } catch {}
      }
      resolve({
        ok: false,
        error: err
          ? (err.killed ? '签名超时' : String(stderr || err.message || '签名进程异常').slice(-500))
          : '签名无输出'
      })
    })
  })
}

/** 生成 a_bogus 参数 */
export async function signABogus (url) {
  const res = await run('sign_cli.js', { url, uifid: '', method: 'GET', body: '' })
  if (!res || !res.ok || !res.a_bogus) throw new Error('a_bogus 生成失败：' + ((res && res.error) || '未知错误'))
  return res.a_bogus
}

/** 生成 x-secsdk-web-signature，返回完整签名 URL */
export async function signSecsdk (url) {
  const res = await run('sign_websign.js', { url })
  if (!res || !res.ok || !res.signed_url) throw new Error('secsdk 签名失败：' + ((res && res.error) || '未知错误'))
  return res.signed_url
}

/** 两步签名：先 a_bogus，再 secsdk */
export async function signUrl (baseUrl) {
  const aBogus = await signABogus(baseUrl)
  return signSecsdk(baseUrl + '&a_bogus=' + encodeURIComponent(aBogus))
}

/** 自检：签名链路是否可用 */
export async function signerSelfCheck () {
  const probe = 'https://www.douyin.com/aweme/v1/web/collects/list/?device_platform=webapp&aid=6383&channel=channel_pc_web&count=1&cursor=0'
  try {
    const signed = await signUrl(probe)
    return { ok: signed.length > 100 }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}
