/**
 * 面向用户的错误文案与时间格式化
 *
 * 原则：错误信息必须能指导下一步怎么做，而不是丢一串堆栈。
 */
import { log } from './logger.js'

/** 把异常翻译成群里能看懂的提示 */
export function friendlyError (err) {
  const message = String((err && err.message) || err || '未知错误')
  const code = err && err.code
  if (code === 'no_cookie') return message + '\n👉 把抖音 Cookie 填进 config/config/config.yaml，或写入 config/cookie.txt'
  if (code === 'no_login') return message + '\n👉 浏览器重新登录抖音，复制新的完整 Cookie'
  if (code === 'sign') return message + '\n👉 发送「抖音登录」重建签名环境后再试'
  if (code === 'not_found') return message + '\n👉 发送「抖音收藏」查看可用命令'
  if (code === 'empty') return message + '\n👉 换一个收藏夹，或发送「抖音更新」刷新缓存'
  return message
}

/** 相对时间：刚刚 / 3 分钟前 / 11-20 01:30 */
export function formatTime (ts) {
  if (!ts) return '从未'
  const diff = Date.now() - ts
  if (diff < 60 * 1000) return '刚刚'
  if (diff < 3600 * 1000) return Math.floor(diff / 60000) + ' 分钟前'
  if (diff < 24 * 3600 * 1000) return Math.floor(diff / 3600000) + ' 小时前'
  const date = new Date(ts)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 记一条错误日志并返回给用户的文案 */
export function reportError (err) {
  if (err && err.stack && !err.code) log.error(String(err.stack))
  else log.warn(String((err && err.message) || err))
  return '❌ ' + friendlyError(err)
}
