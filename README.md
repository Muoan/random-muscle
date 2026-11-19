# 🎲 DYlove-Plugin

从抖音收藏夹里随机抽一条**视频或图集**，下载好、转好码、发到群里。
用起来像一个「收藏夹 API」：收藏夹叫什么，命令就叫 `#随机<收藏夹名>`。

**配置只有一步：填 cookie。** 命令、统计、缓存、签名环境全部自动。

---

## ✨ 为什么简单

| 以前的麻烦 | 现在 |
| --- | --- |
| 要手填 `webid`、`verifyFp` | 不需要，`webid` 从签名环境自动读 |
| 要自己跑脚本导出签名环境 | 插件自动用无头浏览器导出（5~10 秒，失败自动换 python 方案） |
| 一个命令要手写一行配置 | 收藏夹建好就有命令，配置可以完全不动 |
| 不知道每个收藏夹有多少视频/图集 | 自动统计：视频 X / 图集 Y |
| 重启后第一次要等近 1 分钟 | 列表落盘缓存，重启秒回 |
| 抽到 200MB 视频直接报错 | 自动换一条（最多 3 次），并把超大的拉黑 |
| 只支持视频 | 图集也能发，自动转 jpg 分批发送 |

## 📦 安装

```bash
# 1. 放进插件目录
git clone --depth=1 https://github.com/Muoan/DYlove-Plugin.git ./plugins/DYlove-Plugin/

# 2. 装 ffmpeg（转码 + 图片格式转换）
apt install -y ffmpeg

# 3. 重启 Yunzai
```

首次启动会生成 `config/config/config.yaml`，填入 cookie 再重启（或者只改 `config/cookie.txt`，那就连重启都不用）。

## 🍪 配置 Cookie（唯一必填）

1. 浏览器登录 [douyin.com](https://www.douyin.com)
2. 按 `F12` → **网络 / Network** → 随便点一个 douyin 请求
3. 复制请求头里 `Cookie:` 后面那一整行

两种放法，任选其一：

```yaml
# 方式 A：config/config/config.yaml
cookie: 'enter_pc_once=1; UIFID_TEMP=...'
```

```bash
# 方式 B（推荐，换号只改这个文件）
echo '整行cookie' > plugins/DYlove-Plugin/config/cookie.txt
```

> cookie 里要有 `sessionid`，否则说明没登录。重新登录后覆盖新 cookie 即可，签名环境会自动重建。

## 🎮 命令

| 命令 | 说明 |
| --- | --- |
| `#随机<收藏夹名>` | 随机一条，如 `#随机肌肉男` |
| `#随机` | 只配了一个收藏夹时直接发，多个则列出清单 |
| `#抖音收藏` | 收藏夹清单 + 视频/图集数量 + 对应命令 |
| `#抖音状态` | 账号、Cookie、签名环境、缓存、签名自检 |
| `#抖音帮助` | 用法说明 |
| `#抖音更新 [收藏夹]` | 立即全量刷新并统计（主人） |
| `#抖音登录` | 重建签名环境（主人） |
| `#抖音清缓存` | 清空本地缓存（主人） |

`#` 可省略，`/随机肌肉男` 也认。

### 图集也支持

`#随机肌肉男` 抽到图集时，会：

1. 下载全部图片（最多 `maxImages`，默认 30 张）
2. webp 自动转 jpg，超过 1440 宽自动缩放
3. 按 `imageBatch`（默认 9 张）分批发送，说明文字跟在第一批后面

只想发视频或只想发图集：改 `defaultType: video / image`，或在单条命令上写 `type`。

## ⚙️ 配置说明

完整注释见 `config/config/config.yaml`，常用的几个：

```yaml
commands: []          # 不填 = 自动生成；要改命令名/指定收藏夹再填
exclude: [学习]       # 自动生成时排除某些收藏夹
defaultType: auto     # auto 视频+图集 / video 仅视频 / image 仅图集
groups: ['123456']    # 只允许这些群使用，留空=所有群
maxImages: 30         # 一条图集最多发多少张
imageBatch: 9         # 每批发多少张
recentSkip: 15        # 最近 15 条内不重复
refreshMs: 1800000    # 30 分钟增量刷新
fullRefreshMs: 7200000 # 2 小时全量校准（直链约 3 小时过期）
```

自定义命令示例：

```yaml
commands:
  - 随机肌肉男                       # 最简：字符串
  - cmd: 来点美女
    name: 美女
    type: image
  - cmd: 随机壁纸
    collectionId: '7528613128372901690'
```

## 🗂️ 目录结构

```
DYlove-Plugin/
├─ index.js                 插件入口（加载 apps）
├─ apps/
│  ├─ random/random.js      随机视频/图集
│  ├─ query/list.js         #抖音收藏 / #抖音状态 / #抖音帮助
│  └─ admin/admin.js        #抖音更新 / #抖音登录 / #抖音清缓存
├─ components/
│  ├─ Config.js             YAML 配置（监听热更新）
│  ├─ Douyin.js             接口 + 缓存 + 随机
│  ├─ Downloader.js         视频下载转码 / 图集下载转 jpg
│  ├─ Sender.js             消息组装（视频、图集分批）
│  ├─ Env.js                签名环境自动导出
│  ├─ Signer.js             a_bogus + secsdk 签名
│  ├─ Errors.js             面向用户的错误文案
│  ├─ logger.js paths.js YamlReader.js index.js
├─ config/
│  ├─ default_config/config.yaml  默认配置（随插件分发）
│  ├─ config/config.yaml          你的配置（自动生成，已 gitignore）
│  └─ help/dylove-help.js         帮助菜单
├─ lib/runtime/             签名运行时（内置，无需外部服务）
├─ lib/reverse/             websign_env.json（自动生成）
├─ data/
│  ├─ cache.json            作品缓存（自动生成）
│  └─ collections.json      收藏夹统计快照（自动生成）
└─ tools/
   ├─ dump_env.cjs          puppeteer 导出签名环境
   ├─ dump_env.py           python 备用
   └─ check.js              命令行自检
```

## 📊 收藏夹统计

插件在后台全量同步时，会按作品类型统计每个收藏夹：

```
📚 抖音收藏夹（4 个）
1. 肌肉男 · 1005 条
   已缓存 视频 436 / 图集 143 · 3 分钟前更新
   命令：#随机肌肉男
2. 学习 · 118 条
   还没统计，发送「#抖音更新」立即抓取
```

> 收藏夹显示 1005 条、实际缓存 579 条，是抖音只返回可用作品，
> 其余是已删除/私密内容，不是插件漏抓。

统计快照同时写到 `data/collections.json`，方便面板或其它程序读取。

## 🔧 排错

| 现象 | 处理 |
| --- | --- |
| 提示没配置 Cookie | 填 `config/config/config.yaml` 或写 `config/cookie.txt` |
| Cookie 不完整 / 未登录 | 重新登录抖音，复制完整 Cookie（要有 sessionid） |
| 签名失败 | 发 `#抖音登录` 重建；仍失败看日志里的 chromium 报错 |
| 没有收藏夹 | 账号里还没收藏夹，或 Cookie 已失效 |
| 图集发不出去 | 看是否超过 QQ 的图片限制，调小 `maxImages` / `imageBatch` |
| 视频太大 | 调大 `maxFileMB`，或等它自动换一条 |

后台日志关键字：`[DYlove]`。

本地自检（不启动机器人）：

```bash
cd plugins/DYlove-Plugin
node tools/check.js                    # 配置 / 签名 / 收藏夹 / 统计
node tools/check.js --pick 肌肉男       # 随机挑一条看看
node tools/check.js --download 肌肉男   # 下载并验证转码
node tools/check.js --env              # 强制重建签名环境
```

## 💬 交流

QQ群：[872488071](https://qm.qq.com/q/SA5dEJf6MM)

## ⚠️ 声明

素材来源于网络，仅供交流学习，严禁商用和非法用途。抖音数据版权归抖音及原作者所有。
本插件只读取你自己账号的收藏夹，不会上传、不会二次分发你的数据。
