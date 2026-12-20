# LX Music Desktop

本仓库是由 `starkyYourEyes` 独立维护的 LX Music 桌面定制版（当前版本 `v3.0.0`）。软件界面显示名称与图标继续使用 `LX Music`，应用标识（`com.starkyyoureyes.lxmusic.desktop`）、发布渠道、存储目录、深链协议（`starkylx://`）、同步身份与备份扩展名（`.slxmc`）均由本仓库独立维护。

## 核心功能

| 模块 | 主要能力 |
| --- | --- |
| 多平台个性化推荐 | 接入**网易云音乐**（每日推荐、私人 FM、雷达歌单、风格分类推荐、相似歌曲）、**QQ 音乐**（猜你喜欢、每日 30 首、刷歌模式、私荐歌单）与**酷狗音乐**（每日推荐、风格推荐、私人 FM、精选歌单与榜单），支持扫码或账号登录授权 |
| 歌单管理与平台歌单 | 自动同步并支持手动刷新三大平台“我创建的 / 我收藏的”歌单；本地个人歌单支持自定义分组、跨组移动、拖拽排序、歌曲去重、简介/封面编辑，以及通过链接或 ID 打开外部歌单 |
| 播放与音源调度 | 支持本地 JS / 在线链接导入自定义源，内置 GitHub 音源仓库（`pdone`、`ikun`）分组测试与一键更新；内置“GD 音乐台”音源；支持主播放源按仓库筛选、**按平台指定音源**与**备用播放源**顺序回退 |
| 边听边存与音效 | 本地流式代理音频缓存（可选 `1 GB`～`50 GB` 上限、仅缓存个人列表曲目、自定义目录，以及完整缓存自动归档到下载目录并保留 `.m4a` / `.ogg` 等原始扩展名）；支持提前缓冲下一首、自动切歌交叉淡化、10 段均衡器、卷积混响、3D 环绕与变调变速 |
| 本地音乐与 WebDAV | 支持扫描多个本地音乐目录并解析音频标签与内嵌封面；接入 WebDAV 云盘（如坚果云、NAS）流式浏览播放，并支持将本地歌曲直接上传至 WebDAV 指定目录 |
| 界面、详情页与桌面歌词 | 多套内置主题与自定义主题编辑器、预模糊背景与透明度调节、可调播放栏高度与音质徽标、侧栏字号与列表缩放；播放详情页提供黑胶唱针动画、封面氛围光效与环形进度；独立桌面歌词窗口支持逐字歌词（LXLRC）、翻译、罗马音、单双行自适应、置顶与穿透锁定 |
| 数据同步、一起听与开放 API | 局域网/跨设备服务端与客户端同步（支持列表、不喜欢列表、`listProfile:1` 歌单资料及受控自定义源同步）；基于同步房间服务的“一起听”（共享播放状态与待播队列）；本地 HTTP 开放 API（状态查询、SSE 实时订阅与播放控制） |
| 听歌统计与按需内存治理 | 按真实播放时长记录累计时长、今日与近 7 天趋势及常听歌曲排行；8 项可选功能模块支持 `关闭 / 按需加载 / 常驻` 策略，配合三档缓存策略、空闲音源回收与后台隐藏窗口内存裁剪 |

## 界面预览

![推荐界面](./doc/images/recommendation.png)

![我的列表界面](./doc/images/my_list.png)

## 下载与反馈

- Releases：<https://github.com/starkyYourEyes/lx-music-desktop/releases>
- Issues：<https://github.com/starkyYourEyes/lx-music-desktop/issues>

本项目**不包含内置自动更新检查**，请直接前往本仓库 Releases 页面获取新版本。提交问题前请先搜索现有 Issues，并附带系统环境、软件版本、复现步骤与相关日志信息。

## 使用与设置说明

设置页入口默认位于左侧栏底部（可在 `设置 -> 外观` 中切换至顶部账号菜单），左侧导航按功能划分为 **常用**（`通用`、`外观`、`播放`、`歌词`）、**音乐与内容**（`音源`、`列表与搜索`、`推荐`、`本地音乐与 WebDAV`、`下载`）、**连接**（`快捷键`、`数据同步`、`网络与开放 API`）、**系统**（`功能与内存`、`存储与缓存`、`备份与恢复`）以及底部的 `听歌时间` 与 `关于 LX Music`。

### 1. 音源配置（`设置 -> 音源`）

- **音源框架**可选 LX（默认）、MF 或双框架。切换到 MF 或双框架后，可按[插件使用说明](./doc/music-free.md)安装 MusicFree 插件，用于搜索、导入歌单、播放和下载。未启用 MF 时，插件工作线程不会启动。
- **自定义源管理**：支持导入本地 `.js` 脚本、通过 HTTP 链接在线导入，或对内置登记的 GitHub 音源仓库（`pdone/lx-music-source`、`Macrohard0001/lx-ikun-music-sources`）执行按仓库连接测试与一键覆盖更新（自动校验并跳过无效脚本，不影响其他仓库和本地导入的音源）。
- **主播放源与备用播放源**：主播放源区域可按仓库分组（`pdone`、`ikun`、`其他`）快速筛选切换；在“备用播放源”中添加候选源并调整上下顺序后，当首选音源解析失败或返回无效媒体流时，播放器会按顺序回退尝试且不重复请求同一音源。
- **按平台指定音源**：可分别为酷我、酷狗、QQ 音乐、网易云、咪咕单独指定优先音源，未指定的平台沿用主播放源。播放、预加载和下载均遵循该策略；所选自定义源被移除后，对应平台自动恢复沿用主播放源。
- **GD 音乐台**：在主播放源 `其他` 分组下可直接启用内置的“GD 音乐台”，也可将其加入备用播放源，无需导入外部脚本。当前对接公开 API 的网易云曲目，支持 `128k`、`192k`、`320k`、`FLAC` 与 `24bit FLAC`（无可用地址时仅向较低音质降级尝试，歌词与封面沿用原有渠道）。

### 2. 音频缓存与存储管理（`设置 -> 播放` / `存储与缓存`）

- [播放音质、过渡和高级均衡器](./doc/audio-playback.md)介绍了高音质档位、严格音质、淡入淡出、交叉淡化、跳过片尾静音和均衡器配置。
- 在 `设置 -> 播放 -> 音频缓存` 中可开启“边听边存”（默认启用，默认上限 `2 GB`，可选 `1 GB`、`2 GB`、`5 GB`、`10 GB`、`20 GB`、`50 GB`），支持限制“仅缓存我的列表中的歌曲”、自定义缓存目录，以及开启“完整缓存自动归档到下载目录”。
- 在 `设置 -> 存储与缓存` 中可分别查看并清理资源缓存、换源匹配缓存、歌曲 URL 缓存、原始歌词缓存及本地音频流缓存（区分已完成与分片缓存数量）。

### 3. 本地音乐、WebDAV 与外部歌单

- **本地音乐与 WebDAV**：在 `设置 -> 本地音乐与 WebDAV` 中添加本地扫描目录，或配置 WebDAV 服务器地址（默认示例路径 `https://dav.jianguoyun.com/dav/starky-lx-music`）、用户名与应用密码。凭据保存后可在侧边栏“我的云盘”流式播放远端音乐，或在“本地音乐”页面将曲目上传至 WebDAV 目标目录。
- **打开外部歌单**：在歌单页面点击“打开歌单”，选择对应音乐平台后输入歌单完整链接或纯歌单 ID 即可加载；若平台分享链接为短链，建议先在浏览器打开获取包含歌单 ID 的地址后再填入。

### 4. 数据同步与自定义源同步（`设置 -> 数据同步`）

- 支持 **服务端模式**（默认端口 `23332`）与 **客户端模式**，在可信局域网中通过连接地址与连接码完成首次配对认证，支持查看和移除已认证设备。
- 支持同步个人列表、不喜欢列表以及可选的 `listProfile:1` 歌单扩展资料（歌单简介、封面链接、分组与创建时间，两端均支持时自动启用）。
- **自定义源同步安全控制**：由于自定义源包含可执行脚本，服务端默认开启“允许其他设备拉取自定义源”，但**默认关闭“允许接收自定义源推送”**。如需从客户端向服务端推送合并或覆盖音源，请先在服务端显式开启该开关。

### 5. 开放 API（`设置 -> 网络与开放 API`）

启用开放 API（默认端口 `23330`，默认仅监听 `127.0.0.1`）后，可通过本地 HTTP 接口读取状态或控制播放器：

- **只读与订阅接口**：
  - `GET /status`：返回当前播放状态 JSON（可通过 `?filter=status,name,singer,albumName,lyricLineText,duration,progress,playbackRate` 按需筛选字段）。
  - `GET /lyric`：返回当前歌曲 LRC 歌词纯文本。
  - `GET /lyric-all`：返回包含原文、翻译、罗马音与逐字歌词的 JSON。
  - `GET /subscribe-player-status`：通过 Server-Sent Events（SSE）实时订阅播放器状态变更（同样支持 `filter` 参数）。
- **播放控制写接口**：
  - `GET /play`、`/pause`、`/skip-next`、`/skip-prev`、`/collect`、`/uncollect`
  - `GET /seek?offset=<秒>`、`/volume?volume=<0-100>`、`/mute?mute=<true|false>`
- **局域网与跨站写保护**：本机访问已内置 `Host` 与 `Sec-Fetch-Site` 跨站拦截；当开启“允许局域网访问”绑定非回环地址时，所有控制类写请求**必须附带非空请求头 `X-LX-Open-API: 1`**（例如 `curl -H "X-LX-Open-API: 1" http://192.168.1.10:23330/pause`），否则服务端将返回 `403 Forbidden`。

### 6. 功能与内存控制（`设置 -> 功能与内存`）

可对 `网易云推荐`、`QQ 音乐推荐`、`酷狗推荐`、`下载`、`桌面歌词`、`音效`、`音频可视化` 与 `自定义托盘菜单` 共 8 项模块独立设置 `关闭`、`按需加载` 或 `常驻`，并调整内存缓存档位（`紧凑 / 均衡 / 宽裕`）、自定义源空闲卸载时间（`1 / 5 / 15 分钟` 或 `从不`）及“简化视觉效果”。主窗口最小化或隐藏至托盘满 2 分钟后，主进程会自动触发渲染进程内存裁剪。

### 7. 深链协议（URL Scheme）

应用注册并使用独立深链协议 `starkylx://`（不兼容旧版协议前缀），支持通过命令行参数或系统链接唤起动作，例如：

- `starkylx://music/play?...` / `starkylx://music/search/...`
- `starkylx://songlist/open?...`
- `starkylx://player/play`、`starkylx://player/pause`、`starkylx://player/togglePlay`、`starkylx://player/skipNext`、`starkylx://player/skipPrev`

## 数据存储与兼容性

- **状态与缓存物理隔离**：个人歌单、播放统计与配置等持久状态与可重建缓存分别存放在独立的 SQLite 数据库中，长连接页缓存上限受控，并在启动阶段执行 Schema 校验、异常恢复检测与数据库备份轮转；平台登录 Cookie、WebDAV 凭据与同步密钥通过系统加密凭据库隔离保存。
- **安装版目录与无损迁移**：首次使用当前技术标识启动时，若检测到旧版安装目录数据，会自动将其复制到新目录（`<appData>/starky-lx-music-desktop/LxDatas`），**旧目录不会被删除或修改**。缓存数据存放于系统缓存目录（Windows `%LOCALAPPDATA%/starky-lx-music-desktop/cache`、macOS `~/Library/Caches/starky-lx-music-desktop/cache`、Linux `${XDG_CACHE_HOME:-~/.cache}/starky-lx-music-desktop/cache`），Electron 会话与运行时独立存放在 `runtime` 目录。
- **便携版目录与自动升级**：Windows 便携版在程序旁使用 `portable/` 目录，并按职责隔离为 `portable/profile`（用户数据）、`portable/cache`（缓存）、`portable/runtime`（Electron 运行时与会话）、`portable/temp`（临时目录）与 `portable/backups`（备份）。旧版 `portable/userData` 数据在首次启动时会通过带日志校验的迁移流程自动升级至 `portable/profile`。
- **备份与导出兼容**：导出完整备份、列表备份与设置备份统一使用 `.slxmc` 扩展名（如 `starky_datas_v2.slxmc`、`starky_list.slxmc`、`starky_setting_v2.slxmc`，保留歌单分组与资料）；导入恢复时同时支持 `.slxmc`、旧版 `.lxmc` 与 JSON 备份文件，另支持导出 TXT / CSV 格式歌单列表。
- **同步身份与协议兼容**：桌面同步默认优先使用当前定制版的桌面端与移动端身份（`starky_lx_music_desktop` / `starky_lx_music_mobile`），同时内置旧版同步协议兼容协商能力，已配对设备按各自绑定的协议通信。

## 项目架构

项目基于 **Electron 37 + Vue 3 + Vue Router 4 + TypeScript 5.9 + Webpack 5** 构建，生产环境并行编译 `main`、`renderer`、`renderer-lyric` 与 `renderer-scripts` 四个目标产物：

```text
├── src/
│   ├── main/             # Electron 主进程：启动引导、存储协调、平台账号服务、音源沙箱、同步、WebDAV、开放 API、流式缓存代理
│   │   └── worker/       # Node Worker 线程：better-sqlite3 主状态库与缓存库读写服务
│   ├── renderer/         # 主窗口渲染进程（Vue 3）：多平台推荐、歌单分组、播放器与 Web Audio 音效、设置中心
│   │   └── worker/       # Web Worker：音乐下载写入、本地音频元数据与封面解析
│   ├── renderer-lyric/   # 桌面歌词独立窗口渲染进程
│   ├── common/           # 跨进程共享模块：项目身份常量、存储契约校验、同步协议、性能策略、通用工具与类型定义
│   └── lang/             # 多语言国际化资源（简体中文、繁体中文、英文）
├── build-config/         # Webpack 多目标构建配置、electron-builder 打包钩子、原生模块补丁与单元/集成测试套件
└── scripts/              # 测试环境隔离运行器与专项契约校验脚本
```

## 开发与构建

环境要求：**Node.js >= 22**，**npm >= 8.5.2**。

```bash
# 安装依赖
npm install

# 启动开发环境（热重载）
npm run dev

# 代码规范与类型检查
npm run lint
npm run typecheck

# 运行全量默认测试（TypeScript 类型检查 + Node 单元测试 + 专项测试脚本，自动使用隔离的临时存储目录）
npm test

# 编译生产环境 bundle（输出至 dist/）
npm run build

# 打包未压缩的应用目录（输出至 build/，便于本地验证打包产物）
npm run pack:dir
```

常用平台打包命令（产物写入 `build/`）：

- **Windows**：`npm run pack:win`（含安装包与 7z 绿色包）、`npm run pack:win:portable`（便携版）、`npm run pack:win:7z`
- **macOS**：`npm run pack:mac`（`x64` 与 `arm64` DMG）
- **Linux**：`npm run pack:linux`（`deb`、`AppImage`、`rpm`、`pacman`）

## 许可证与来源

代码继续按 [Apache License 2.0](./LICENSE) 发布，应用内补充协议与第三方许可证保留在 [`licenses/`](./licenses/) 目录。

本项目基于 [lyswhut/lx-music-desktop](https://github.com/lyswhut/lx-music-desktop) v2.12.1，感谢原作者及贡献者。基线之后的修改和发布由当前维护者负责，详细说明见 [UPSTREAM.md](./UPSTREAM.md)。

GD 音乐台播放接口由 [GD音乐台（music.gdstudio.xyz）](https://music.gdstudio.xyz/) 提供，参数和音质处理参考 [Morpheus799/gdstudio-repo](https://github.com/Morpheus799/gdstudio-repo)。公开接口当前限制为每 5 分钟 50 次请求，客户端达到限制会停止请求并提示稍后重试；GD 返回的音频地址不写入网易云/QQ 的账号缓存。支持范围以[官方 API 文档](https://music-api.gdstudio.xyz/api.php)为准；酷我在本次验证中返回不支持，需签名服务的平台暂未接入。使用接口须遵守其学习参考、署名及非商业使用等声明。
