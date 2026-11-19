/**
 * 路径常量
 *
 * 所有目录都基于插件自身位置推导，不依赖 process.cwd()，
 * 这样插件放在任何目录、单独跑脚本都能用。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** 插件根目录 */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 配置目录 */
export const CONFIG_DIR = path.join(ROOT, 'config')

/** 默认配置（随插件分发，勿手改业务值） */
export const DEFAULT_CONFIG_FILE = path.join(CONFIG_DIR, 'default_config', 'config.yaml')

/** 用户配置（首次启动从默认配置复制，可随意改） */
export const USER_CONFIG_FILE = path.join(CONFIG_DIR, 'config', 'config.yaml')

/** 可选的 cookie 文件（更方便替换，改完即时生效） */
export const COOKIE_FILE = path.join(CONFIG_DIR, 'cookie.txt')

/** 数据目录（缓存 / 会话） */
export const DATA_DIR = path.join(ROOT, 'data')

/** 临时文件目录 */
export const TMP_DIR = path.join(os.tmpdir(), 'dylove-plugin')

/** 签名环境（自动生成） */
export const ENV_FILE = path.join(ROOT, 'lib', 'reverse', 'websign_env.json')

/** 建好运行需要的目录 */
export function ensureDirs () {
  for (const dir of [
    DATA_DIR,
    TMP_DIR,
    path.join(DATA_DIR, 'session'),
    path.join(CONFIG_DIR, 'config'),
    path.join(CONFIG_DIR, 'default_config')
  ]) {
    try { fs.mkdirSync(dir, { recursive: true }) } catch {}
  }
}
