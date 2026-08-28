# random-muscle（随机肌肉男）

Yunzai v3 插件：发送 `#随机肌肉男`，从抖音收藏合集「肌肉男」中随机挑一条视频，下载 → HEVC 转码 → 发到群里。

> 本插件为**自包含实现**，抖音签名链路（a_bogus + secsdk 三件套）已内嵌，不依赖任何独立 API 服务。

## 功能

- 任意命令：`#随机肌肉男` / `随机肌肉男`（命令在 `config.json` 的 `commands` 里自由配置，可加多个，如 `随机美女`）
- 自动转码：抖音视频常为 HEVC 编码，QQ 无法播放，插件检测到后自动转 H.264
- 智能缓存：每个命令的收藏夹独立缓存，插件加载后 3 秒后台预热，之后每 30 分钟自动刷新，随机秒回
- 失败降级：视频下载失败时回复抖音分享链接；文件超过 80MB 拒发

## 安装

1. 将本插件目录放到 `Yunzai/plugins/` 下：

   ```bash
   cd Yunzai/plugins
   git clone https://github.com/Muoan/random-muscle.git
   ```

2. 复制配置模板并填写（各值获取方法见下文）：

   ```bash
   cd random-muscle
   cp config/default.example.js config/default.js
   # 编辑 config/default.js：填 cookie、webid、verifyFp 等
   ```

3. 安装系统依赖（ffmpeg / ffprobe）：

   ```bash
   # Debian/Ubuntu
   apt install -y ffmpeg
   ```

4. 重启 Yunzai，插件自动加载（加载后约 1 分钟完成首次预热）。

## 配置文件

插件根目录 `config/default.js`（**仓库只提供 `config/default.example.js` 模板，你的真实配置不会上传**；复制模板改名为 `default.js` 再填，该文件已被 gitignore）：

```json
{
  "commands": [
    { "cmd": "随机肌肉男", "name": "肌肉男", "collectionId": "7475319952551991098" },
    { "cmd": "随机美女", "name": "美女", "collectionId": "7475319952551990000" }
  ],
  "cookieFile": "/www/wwwroot/抖音cookie.txt",
  "webid": "7645863215264892451",
  "verifyFp": "verify_mtcslkpr_yLSSRQN2_hfl4_4u6q_9tre_KcxK6FzGlnEx",
  "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  "referer": "https://www.douyin.com/user/self?from_tab_name=main&showSubTab=favorite_folder&showTab=favorite_collection",
  "pageSize": 20,
  "refreshMs": 1800000
}
```

### commands（添加命令）

数组，每个元素一个命令，对应一个收藏夹：

| 字段 | 说明 |
| --- | --- |
| `cmd` | 触发命令（无需加 #，如 `随机肌肉男`） |
| `name` | 展示名称（回复文案用），也用于按名称匹配合集 |
| `collectionId` | 收藏合集 ID（`collects_id`），留空则按 `name` 在账号下自动查找 |

**添加新命令三步**：

1. 抖音 App/网页里创建一个收藏夹（如「美女」）并收藏视频；
2. 获取 `collects_id`：浏览器打开抖音收藏页 → F12 → Network 搜 `collects` → 响应里的 `collects_id_str`（或从 `https://www.douyin.com/collects/<ID>` 的地址栏复制）；
3. `commands` 数组加一行 → 重启 Yunzai → 群里发 `#随机美女`。

> 每个命令的收藏夹独立缓存，启动后自动预热，30 分钟自动刷新；命令会同时匹配带不带 `#` 的写法。

### 其他字段

| 字段 | 说明 |
| --- | --- |
| `cookieFile` | 抖音登录 Cookie **文件路径**（文件内容是 `cookie` 开头的完整字符串），改文件即生效 |
| `cookie` | 也可以直接填 Cookie 字符串（填了它就用它，`cookieFile` 忽略） |
| `webid` | 抖音 webid，取自已登录的抖音网页 |
| `verifyFp` | verify_fp 值，取自已登录的抖音网页 |
| `ua` | 请求 UA，需与导出 Cookie 的浏览器一致 |
| `referer` | 合集页 referer，一般无需修改 |
| `pageSize` | 分页大小，默认 20 |
| `refreshMs` | 全量缓存刷新间隔（毫秒），默认 30 分钟 |

### 必填项

- **`cookieFile`** 或 **`cookie`**（二选一）：抖音网页登录后的完整 Cookie。
  - 推荐 `cookieFile`：指向一个文本文件，文件内容为 Cookie 字符串；Cookie 更新后**自动生效**，无需改配置。
  - 或直接在配置里写 `"cookie": "cookie=xxx; ttwid=xxx; ..."`（换 cookie 需改配置并重启）。
  - 获取方式：浏览器登录抖音 → F12 开发者工具 → Network 里任意请求 → 复制 `Cookie` 请求头。

### 各值怎么获取

所有值都能从浏览器 F12 开发者工具里拿到，不用装任何东西：

1. **登录抖音**（用 Chrome/Edge），按 `F12` 打开开发者工具，切到 **Network（网络）** 标签；
2. 随便点一个请求（筛选 `douyin.com`，建议点带 `collects` 字样的接口），看 **Headers（请求头）**：

| 配置项 | 在哪里找 |
| --- | --- |
| `cookie` / cookie 文件内容 | 请求头里的 `Cookie:` 一整行（很长，全选复制） |
| `webid` | 请求 URL 问号后面的参数 `webid=...` |
| `verifyFp` | 请求 URL 参数 `verifyFp=...` |
| `ua` | 请求头 `User-Agent:` 一整行 |
| `commands[].collectionId` | 网络请求（如 `collects/video/list`）响应 JSON 里的 `collects_id_str`；或地址栏 `douyin.com/collects/<这串数字>` |
| `commands[].name` | 你的收藏夹名字（抖音里收藏夹叫啥就填啥，collectionId 留空时按名字自动找） |

3. 把拿到的值填进 `config.example.json` 复制出的 `config.json`，重启 Yunzai。

> 提示：`webid` / `verifyFp` 换浏览器或重新登录后一般会变，cookie 过期重登后建议一起重新拿一遍。

### 会话密钥（重要）

抖音签名（x-secsdk-web-signature）依赖浏览器会话密钥，文件位于 `lib/reverse/websign_env.json`，**与导出 Cookie 的浏览器会话绑定**。

该文件**不随仓库分发**（已 gitignore），首次安装或浏览器重新登录抖音后需自行导出：

1. 安装 Playwright：`pip install playwright && playwright install chromium`（或使用系统 chromium）
2. 执行导出脚本：

   ```bash
   cd random-muscle/tools
   python3 dump_env.py --cookie /路径/抖音cookie.txt
   ```

   脚本会用 Cookie 打开抖音网页，等待 secsdk 初始化后导出 `localStorage` 密钥写入 `lib/reverse/websign_env.json`（可用 `--bin` 指定 chromium 路径）。

3. 确认输出 `has_use: True`（存在 webSignUrl），然后重启 Yunzai。

> 提示：Cookie 更新后插件会自动同步到密钥文件并生效；但**重新登录后必须重新运行导出脚本**。

## 使用

```text
#随机肌肉男
```

首次触发若对应收藏夹缓存未就绪，会自动拉取全量（约 1 分钟），之后秒回。

## 目录结构

```text
random-muscle/
├── index.js               # 插件入口（自动加载 apps/ 下所有命令）
├── apps/
│   └── random.js          # 命令类（标准 plugin.js 基类，动态生成命令规则）
├── components/
│   ├── index.js           # 组件统一导出
│   └── douyin.js          # 抖音 API 核心（签名 / 拉取 / 缓存 / 随机）
├── config/
│   ├── default.example.js # 配置模板（复制为 default.js 后填写）
│   └── default.js         # 你的真实配置（gitignore，不会上传）
├── tools/
│   └── dump_env.py        # 会话密钥导出脚本（Playwright）
└── lib/
    ├── runtime/           # 签名运行库（bdms + secsdk，CommonJS）
    └── reverse/           # websign_env.json（浏览器会话密钥，gitignore）
```

## 常见问题

- **报「a_bogus 签名失败 / secsdk 签名失败」**：Cookie 与 `websign_env.json` 不是同一浏览器会话，按上文重新导出密钥。
- **报「未找到合集」**：`collectionId` 与 `collectionName` 都不匹配，或 Cookie 无权限查看该合集。
- **视频发不出来 / 很慢**：检查 `ffmpeg` 是否安装；CDN 偶发慢节点，插件已内置 1 次重试，仍失败会降级为分享链接。
- **改了 `lib/` 下文件不生效**：`lib/` 是 CommonJS（`package.json` 覆盖），改动后需重启 Yunzai。

## License

MIT
