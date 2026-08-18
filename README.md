# dsh-github-trending

[![DSH Plugin](https://img.shields.io/badge/topic-dsh--plugin-7c3aed)](https://github.com/topics/dsh-plugin) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

GitHub 每日热榜悬浮卡片（DSH 插件）。抓取 `github.com/trending` 前 10 项目，
悬浮卡片可点开/关闭：**缩小态在前十名内自动轮播，展开态是完整排行榜，
点击任一项目进入详情页查看 Star 数、简介和 README 摘要**。每日统计默认展示
**前一日**的最终排名，今日实时榜可在日期下拉里切换。

## 功能

- 🔥 悬浮卡片（可拖动，位置记忆），三态切换：
  - **气泡**：关闭后收成一个小 🔥 按钮，点击重新打开
  - **轮播**：缩小态每 4 秒轮播前 10 项目（悬停暂停，圆点可跳转）
  - **榜单**：完整排行（排名 / 项目 / 语言 / 总 Star / 今日新增 Star）
  - **详情**：点击项目查看简介、总 Star、今日新增、Forks、语言、README 摘要，
    可跳转 GitHub
- 📅 每日快照存档：默认展示**前一日最终排名**；今日榜单会持续刷新，次日凌晨
  自动封存为"前一日"
- 🤖 模型工具 `github_trending`：会话里可直接获取榜单数据做总结（支持日期、
  语言、条数参数）
- ⚡ 本地缓存：榜单快照按日期落盘，README 缓存 48 小时，同一天内不重复抓取

## 安装

1. 将 GitHub 仓库加入 DSH 配置：

   `~/.dsh/profiles/web/package.json`：
   ```jsonc
   "dependencies": {
     "dsh-github-trending": "github:Kalinx99/dsh-github-trending#master"
   },
   "dsh": { "profile": { "bundles": [ "dsh-github-trending" ] } }
   ```

   `~/.dsh/profiles/web/cordis.patch.yml`：
   ```yaml
   - insert:
       - id: dsh-github-trending
         name: 'dsh-github-trending'
   ```

2. 在 profile 目录执行 `corepack pnpm install`。本地开发时也可将依赖值换成 `file:G:/Tools/AI/dsh-plugins/dsh-github-trending`。
3. 重启 DSH。右下角会出现 🔥 悬浮卡片。

## 架构

```
lib/
├── trending.js   抓取 + 解析（纯 Node，无 dsh 依赖，可独立测试）
├── store.js      快照存储 <dshHome>/storages/github-trending/
├── index.js      宿主半边：/github-trending/* JSON API + 定时封存 + 模型工具
└── client.js     客户端半边：shell.overlay 插槽上的悬浮卡片（React，无构建）
```

宿主 JSON API（供卡片与后续扩展使用）：

| 路由 | 说明 |
|---|---|
| `GET /github-trending/meta` | 可用日期、今日、默认日期（前一日） |
| `GET /github-trending/list?date=YYYY-MM-DD&limit=10` | 某日榜单；今日会触发实时抓取 |
| `POST /github-trending/refresh` | 强制刷新今日榜单 |
| `GET /github-trending/readme?full_name=owner/repo` | README 摘要（缓存 48h） |

配置（宿主插件 config）：

```js
{
  registerApi: true,     // JSON API
  registerTool: true,    // github_trending 模型工具
  autoRefresh: true,     // 15 分钟热度轮询 + 凌晨封存
  warmup: true,          // 启动后预热一次
  refreshMinutes: 30,    // 榜单缓存新鲜度
  language: '',          // 默认语言过滤（空 = 全语言）
  limit: 10,
}
```

## 已知限制

- GitHub **没有**历史 trending API：前一日排名只能来自本机采集的存档。
  应用持续运行（或每天至少打开一次）时，凌晨 00:02 会自动封存昨日终榜；
  如果某天应用没有运行，默认视图会退到最近一次存档（并在卡片上显示该日期）。
- 抓取依赖 `github.com/trending` 的 HTML 结构；`test/fixtures/trending.html`
  与 `test/smoke-live.mjs` 用于及时发现页面改版。
- 匿名访问 GitHub 有限流；插件已做缓存，但请勿把 refresh 做成高频轮询。

## 测试

```bash
npm test                                             # 全部离线单测
node --test test/smoke-live.mjs                      # 真机抓取冒烟测试（可选）
```
