# 更新记录

## v2.1.0 (2026-11-20)

**结构重构（对齐 Ymoan 插件风格）**

- `apps/` 按功能分子目录：`random/`、`query/`、`admin/`
- 配置改为 YAML：`config/default_config/config.yaml`（默认）+ `config/config/config.yaml`（用户）
- 新增 `components/Config.js`（chokidar 热更新）、`YamlReader.js`
- 新增 `config/help/dylove-help.js` 帮助菜单
- 组件按职责拆分：`Douyin` / `Downloader` / `Sender` / `Env` / `Signer` / `Errors`

**新功能**

- 图集（图文作品）支持：下载全部图片、webp 转 jpg、按批发送
- 自动统计每个收藏夹的「视频 / 图集」数量，`#抖音收藏` 直接看
- 收藏夹统计快照写入 `data/collections.json`
- 新增 `#抖音清缓存`
- 随机抽到超大视频会自动换一条（最多 3 次），并把该作品拉黑

**体验优化**

- 配置改完保存即生效，不用重启
- 新增 `exclude`（自动生成命令时排除收藏夹）、`defaultType`（视频/图集/自动）
- 所有错误文案都带下一步操作指引
- 图集发送失败会自动降级为逐张发送

## v2.0.0 (2026-11-20)

- 配置简化到只填 cookie
- 命令按收藏夹名自动生成
- 签名环境自动导出（puppeteer，失败退回 playwright）
- 作品列表落盘缓存，重启秒回
- 30 分钟增量刷新 / 2 小时全量校准（抖音直链约 3 小时过期）
- 最近 N 条不重复随机
- HEVC 自动转 H.264
- 新增 `#抖音收藏` `#抖音状态` `#抖音帮助` `#抖音更新` `#抖音登录`

## v1.0.0

- 首个版本：`#随机肌肉男` 从抖音收藏合集随机发一条视频
