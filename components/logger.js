/**
 * 统一日志
 *
 * 优先用 Yunzai 的 logger（能进日志文件、带颜色），
 * 在 tools/check.js 这种独立脚本里自动退回 console。
 */
function target () {
  return globalThis.logger || console
}

function write (level, msg) {
  const logger = target()
  const text = '[DYlove] ' + msg
  const fn = logger[level] || logger.log || console.log
  try { fn.call(logger, text) } catch { console.log(text) }
}

export const log = {
  info: (msg) => write('info', msg),
  warn: (msg) => write('warn', msg),
  error: (msg) => write('error', msg),
  debug: (msg) => {
    if (target().debug) write('debug', msg)
  }
}
