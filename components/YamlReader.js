/**
 * YAML 读写小工具
 *
 * 只做最少的几件事：读、取某个 key、写回。写回会丢注释，
 * 所以配置迁移不靠它 —— 用户配置永远不自动改写，只在内存里补默认值。
 */
import fs from 'node:fs'
import YAML from 'yaml'

export default class YamlReader {
  /** @param {string} file yaml 文件绝对路径 */
  constructor (file) {
    this.file = file
    this.jsonData = this.read()
  }

  read () {
    try {
      if (!fs.existsSync(this.file)) return {}
      return YAML.parse(fs.readFileSync(this.file, 'utf8')) || {}
    } catch (e) {
      return {}
    }
  }

  /** 取某个顶层 key，带默认值 */
  get (key, defaultValue) {
    const data = this.jsonData || {}
    return data[key] === undefined ? defaultValue : data[key]
  }

  /** 写回整个文件（会丢注释，非必要不用） */
  set (key, value) {
    const data = this.read()
    data[key] = value
    fs.writeFileSync(this.file, YAML.stringify(data), 'utf8')
    this.jsonData = data
  }
}
