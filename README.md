# 🎲DYlove-Plugin 插件说明

****
## 😍插件介绍：
**发送 `#随机肌肉男`，从你的抖音收藏合集里随机挑一条视频，下载 → HEVC 转 H.264 → 发到群里**

**本插件为自包含实现，抖音签名链路（a_bogus + secsdk 三件套）已内嵌，不依赖任何独立 API 服务**

**命令可自由配置，一个命令对应一个收藏夹，想加「随机美女」只需在配置里加一行**

**本插件拒绝任何【非合理】提议~如遇到问题请截图＋文字叙述提交 issues 或加入 QQ 群反馈即可~**

****

# 😒安装插件：
<details>
  <summary>展开/收起</summary>

**github：**

`git clone --depth=1 https://github.com/Muoan/DYlove-Plugin.git ./plugins/DYlove-Plugin/`

**安装依赖（ffmpeg / ffprobe）：**

```bash
# Debian/Ubuntu
apt install -y ffmpeg
```

**复制配置模板并填写：**

```bash
cd plugins/DYlove-Plugin
cp config/default.example.js config/default.js
# 编辑 config/default.js：填 cookie、webid、verifyFp 等（获取方法见下文）
```

**重启 Yunzai，插件自动加载（加载后约 1 分钟完成首次预热）**

</details>

****
# 😘功能介绍
<details>
<summary>展开/收起</summary>

| 功能名称 | 功能命令 | 功能讲解 |
| ---- | ---- | ---- |
| 随机合集视频 | `#随机肌肉男` | 从抖音收藏合集「肌肉男」随机挑一条视频，自动转码后发到群里 |
| 自定义命令 | `#随机美女` | 在 `config/default.js` 的 `commands` 数组加一行即可（见下文「添加新命令」） |

**功能特性：**

- 自动转码：抖音视频多为 HEVC 编码，QQ 无法播放，插件检测后自动转 H.264
- 智能缓存：每个收藏夹独立缓存，加载后 3 秒后台预热，每 30 分钟自动刷新，随机秒回
- 失败降级：下载失败回复抖音分享链接；文件超 80MB 拒发

</details>

****
# 🤔配置获取：
<details>
<summary>展开/收起</summary>

**配置文件**：`config/default.js`（仓库只提供 `config/default.example.js` 模板，**你的真实配置不会上传**，该文件已被 gitignore）

```js
export default {
  commands: [
    { cmd: '随机肌肉男', name: '肌肉男', collectionId: '' },
    { cmd: '随机美女', name: '美女', collectionId: '' }
  ],
  cookieFile: '',          // 或直接填 cookie 字符串
  webid: '',
  verifyFp: '',
  ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  referer: 'https://www.douyin.com/user/self?from_tab_name=main&showSubTab=favorite_folder&showTab=favorite_collection',
  pageSize: 20,
  refreshMs: 1800000
}
```

**各值怎么获取（F12 一步到位，不用装任何东西）：**

1. 浏览器登录抖音（Chrome/Edge），按 `F12` 打开开发者工具，切到 **Network（网络）** 标签；
2. 随便点一个 douyin.com 请求（建议带 `collects` 字样的接口），看 **Headers（请求头）**：

| 配置项 | 在哪里找 |
| ---- | ---- |
| `cookieFile` 文件内容 | 请求头 `Cookie:` 一整行（很长，全选复制存进文件） |
| `cookie`（直填模式） | 同上，直接粘进配置 |
| `webid` | 请求 URL 问号后的参数 `webid=...` |
| `verifyFp` | 请求 URL 参数 `verifyFp=...` |
| `ua` | 请求头 `User-Agent:` 一整行 |
| `commands[].collectionId` | 网络请求（如 `collects/video/list`）响应 JSON 里的 `collects_id_str`，或地址栏 `douyin.com/collects/<这串数字>` |
| `commands[].name` | 你的收藏夹名字（抖音里叫啥填啥，collectionId 留空时按名字自动找） |

3. 填完重启 Yunzai

> 提示：`webid` / `verifyFp` 换浏览器或重新登录后会变，cookie 过期重登后建议一起重新拿一遍

**添加新命令三步：**

1. 抖音里创建一个收藏夹（如「美女」）并收藏视频；
2. 拿 `collects_id`：F12 → Network 搜 `collects` → 响应里的 `collects_id_str`；
3. `commands` 数组加一行 → 重启 Yunzai → 群里发 `#随机美女`

**会话密钥（重要）：**

签名（x-secsdk-web-signature）依赖浏览器会话密钥，文件在 `lib/reverse/websign_env.json`，**与导出 Cookie 的浏览器会话绑定**，不随仓库分发（已 gitignore）。首次安装或重新登录抖音后需自行导出：

```bash
cd plugins/DYlove-Plugin/tools
python3 dump_env.py --cookie /路径/抖音cookie.txt
```

脚本会用 Cookie 打开抖音网页，等 secsdk 初始化后导出密钥（`--bin` 可指定 chromium 路径），确认输出 `has_use: True` 后重启 Yunzai。Cookie 更新后插件会自动同步生效，但**重新登录后必须重新运行导出脚本**。

</details>

****
# 😂更新：
**在插件目录执行 git pull**

**遇到无法更新或错误提示可删除后重新 clone**

****
# 😜交流：
**QQ群：[872488071](https://qm.qq.com/q/SA5dEJf6MM)**

****
# 😊其他：

**素材来源于网络，仅供交流学习使用，严禁用于商业和非法用途**

**抖音数据版权归抖音及原作者所有，本插件仅作学习交流**
