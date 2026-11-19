/**
 * 帮助菜单（给 Yunzai / miao 帮助系统读取）
 * 没有装帮助系统也不影响插件运行。
 */
export const helpCfg = {
  title: 'DYlove 抖音收藏',
  subTitle: 'DYlove-Plugin',
  colCount: 2,
  colWidth: 265,
  theme: 'all',
  bgBlur: true
}

export const helpList = [
  {
    group: '抖音收藏',
    list: [
      { icon: 80, title: '#随机<收藏夹名>', desc: '随机发一条视频或图集，命令自动生成' },
      { icon: 81, title: '#抖音收藏', desc: '收藏夹清单、视频/图集数量、可用命令' },
      { icon: 82, title: '#抖音状态', desc: 'Cookie、签名环境、缓存与自检' },
      { icon: 83, title: '#抖音帮助', desc: '用法说明' },
      { icon: 84, title: '#抖音更新 [收藏夹]', desc: '立即全量刷新（仅主人）' },
      { icon: 85, title: '#抖音登录', desc: '重建签名环境（仅主人）' },
      { icon: 86, title: '#抖音清缓存', desc: '清空本地作品缓存（仅主人）' }
    ]
  }
]
