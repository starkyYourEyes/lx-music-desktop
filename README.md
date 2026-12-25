# Nyatune Desktop

Nyatune 可以播放电脑和 WebDAV 云盘里的音乐，也能把在线歌曲和本地文件放进同一张歌单。它基于 LX Music 修改，由 [starkyYourEyes](https://github.com/starkyYourEyes/lx-music-desktop) 独立维护，支持 LX 和 MusicFree 两种音源框架。

> 原名 LX Music，v3.0.0 及更早的安装包仍是旧名称和旧图标。安装包和程序的文件名没有变，仍以 `starky-lx-music-desktop` 开头。

## 下载 Windows x64 版

| v3.1.0 | 大小 | 怎么用 |
| --- | ---: | --- |
| **[下载安装版](https://github.com/starkyYourEyes/lx-music-desktop/releases/download/v3.1.0-windows-x64/starky-lx-music-desktop-v3.1.0-x64-Setup.exe)** | 96.9 MiB | 日常使用选这个。运行安装向导，选择安装目录。 |
| **[下载便携版](https://github.com/starkyYourEyes/lx-music-desktop/releases/download/v3.1.0-windows-x64/starky-lx-music-desktop-v3.1.0-x64-portable.exe)** | 87.6 MiB | 放在可写的文件夹中直接运行。数据保存在旁边的 `portable` 文件夹，换电脑时一起带走。 |

**从旧版更新**　先退出正在运行的旧版。原来用安装版的，把自己放在安装目录里的文件移走，再运行新的安装包，更新会清空旧的安装目录。安装目录里有 `portable` 文件夹的，歌单和设置就存在那里，一定要先移走，装好后再放回去。原来用便携版的，把新的 exe 放进旧 exe 所在的文件夹再打开。歌单和设置都会保留，安装版和便携版的数据不互通。

两个版本均未签名。可在下载目录打开 PowerShell，运行 `Get-FileHash .\starky-lx-music-desktop-*.exe -Algorithm SHA256`，将结果与 [SHA256SUMS.txt](https://github.com/starkyYourEyes/lx-music-desktop/releases/download/v3.1.0-windows-x64/SHA256SUMS.txt) 中对应文件的值核对。

应用不会自动检查更新。新版和变更说明请看 [GitHub Releases](https://github.com/starkyYourEyes/lx-music-desktop/releases/latest)。

![「沿海慢车」歌单，左侧是个人歌单，右侧展示歌曲封面、专辑和时长，底部正在播放《海风来信》](./doc/images/my_list.png)

*截图来自 Linux 上运行的桌面版。曲目、歌词和封面为演示制作，安装包不含这些歌曲。*

## 第一次听歌

播放本地音乐无需登录。

1. 点击左下角「设置」，打开「本地音乐/WebDAV」，点「添加文件夹」。
2. 从侧栏进入「本地音乐」。应用会读取曲名、歌手和内嵌封面，双击歌曲即可播放。
3. 如果有歌词，把同名的 LRC 文件放在歌曲旁边，比如 `海风来信.flac` 和 `海风来信.lrc`。

### 云盘和歌单

- **听云盘里的歌**　打开「设置 → 本地音乐/WebDAV」，填入服务器地址、用户名和应用密码。点「测试连接」，成功后点「保存」，再从侧栏「我的云盘」浏览和播放。也可以在「本地音乐」里右键上传歌曲。
- **找回平台歌单**　从侧栏登录网易云音乐、QQ 音乐或酷狗音乐，查看个人推荐和创建、收藏的歌单。拿到分享链接后，点侧栏的「打开歌单」，粘贴完整链接，平台会自动选好。粘贴歌单 ID 时，需要自己选择平台。
- **整理自己的歌单**　点侧栏「歌单」旁的加号创建歌单。点击歌单名旁的铅笔可以换封面、写简介。右键歌单可排序、查找重复歌曲或导出歌单。

## 播放和歌词

点击播放栏左边的封面，打开黑胶唱片和滚动歌词。想反复听某一句，在「设置 → 播放」中开启「点击歌词跳转」，再点带时间标记的歌词。

![播放详情页，左侧是转动的黑胶唱片，右侧高亮当前歌词，底部的进度条贯穿整个窗口](./doc/images/now_playing.png)

在「设置 → 播放」中，先开启「提前缓冲下一首歌曲」，再开启「交叉淡化」，自动切歌时两首歌会短暂重叠。还可以设置淡入淡出、跳过片尾静音和优先音质。详见[播放音质与过渡设置](./doc/audio-playback.md)。

<details>
<summary>调整音效，试用「人声与空间」均衡器配置</summary>

在播放详情页点音效按钮，选择「音效 → 高级均衡器」。下载[示例配置](./doc/advanced-eq.example.json)，点「导入 JSON」，再勾选「启用高级均衡器」。导入会覆盖当前选中的配置，有需要请先导出。

可以把 A 复制到 B，只调 B 的频段，再来回切换试听。下图开启了 M/S 和输入频谱。要显示频谱，请在「设置 → 功能与内存」中把「音频可视化」设为「按需加载」。

![高级均衡器的「人声与空间」配置，显示输入频谱、中置和侧向曲线](./doc/images/advanced_eq.png)

</details>

<details>
<summary>换主题、调字号或开启桌面歌词</summary>

打开「设置 → 外观 → 更多主题」即可切换配色，截图使用「青出于黑」。外观页也能调整侧栏字号和播放栏高度。

先到「设置 → 功能与内存」将「桌面歌词」设为「按需加载」，再到「设置 → 歌词 → 桌面歌词」打开「显示歌词」。在同一页可以调整字体、翻译和罗马音。

![外观设置中的主题选择、背景透明度和动画开关](./doc/images/appearance.png)

</details>

## 在线音源和离线播放

在「设置 → 音源 → 音源框架」里选择以下三种模式之一。切换后，歌单里已有的歌曲仍保留原来的音源信息。

| 模式 | 使用方法 |
| --- | --- |
| LX（默认） | 在「主播放源」中选择可用音源。「其他」分组下有适用于网易云曲目的 GD 音乐台。也可以在「自定义源管理」导入本地 JS 文件或脚本链接。 |
| MF | 在「MusicFree 插件」中导入插件，回到搜索页选中插件，再输入歌名或歌手。 |
| 双框架 | 在搜索页用 LX 和 MF 按钮切换。混合歌单中的每首歌会用各自的框架播放。 |

只导入可信的脚本和插件。插件可以联网，也能收到搜索词、歌曲信息和歌单链接。安装、更新和换机步骤见 [LX 与 MusicFree 音源指南](./doc/music-free.md)。

**搜得到却播不了？** 先确认音源支持这首歌所在的平台。LX 可以按平台指定音源，也能设置备用播放源。开启「严格音质」后，如果音源无法确认所选档位，播放和下载都会失败。接受较低音质时，可以关闭此选项再试。

**想留着离线听？** 在「设置 → 功能与内存」将「下载」设为「按需加载」，到「设置 → 下载」选择保存目录，再从搜索结果或歌单下载。请遵守平台授权和使用条款。

「边听边存」默认最多占用 2 GB，超出后会自动清理旧缓存。想保留已缓存完整的歌曲，可以在「设置 → 播放」开启「完整缓存后自动归档到下载目录」。

## 备份和跨设备使用

- **换电脑前**　先在「设置 → 备份与恢复」导出 `.slxmc` 备份。可以一起备份歌单和设置，也可以单独导出。恢复时也能读取旧版 `.lxmc` 和 JSON 备份。本地音频文件需要另行复制。
- **同步歌单**　请在可信局域网中打开「设置 → 数据同步」。一台设备选择服务端模式，另一台选择客户端模式，用服务地址和连接码配对。可以同步个人歌单和「不喜欢的歌曲」。平台账号自动载入的歌单留在本机，自定义音源和插件需在各台设备分别配置。
- **合计听歌时间**　需要自行部署[独立的同步服务](https://github.com/starkyYourEyes/lx-music-sync-server)（2.2.0 或更新的版本），各台设备都用客户端模式连接。「设置 → 听歌时间」会把各台设备的时长加在一起。连接后，本机的听歌记录（包括以前的）会上传到这个服务，不需要时先在服务的 `config.js` 里关掉。应用自带的服务端模式没有这项功能。
- **和朋友一起听**　同样需要独立的同步服务，也要 2.2.0 或更新的版本。先在服务的 `config.js` 里给朋友单独加一个用户，不要共用连接码，否则两个人的歌单和听歌时间会混在一起。都连上这个服务后，点播放栏右侧的「一起听」创建或加入房间，共享播放状态和待播队列。

## 开放 API 与开发

<details>
<summary>用本机 HTTP 接口读取歌词、控制播放</summary>

在「设置 → 网络与开放 API」启用服务，默认地址为 `http://127.0.0.1:23330`。下面的请求返回当前歌名、歌手和歌词行。

```sh
curl "http://127.0.0.1:23330/status?filter=name,singer,lyricLineText"
```

| 用途 | GET 路径 |
| --- | --- |
| 播放状态和实时订阅 | `/status`、`/subscribe-player-status`（SSE），都支持 `filter` |
| 歌词原文和包含翻译、罗马音的完整数据 | `/lyric`、`/lyric-all` |
| 播放、暂停、切歌 | `/play`、`/pause`、`/skip-prev`、`/skip-next` |
| 定位到第 60 秒、音量调到 30、静音 | `/seek?offset=60`、`/volume?volume=30`、`/mute?mute=true` |
| 收藏和取消收藏 | `/collect`、`/uncollect` |

仅在可信网络中开启局域网访问。开启后，控制类请求必须带有非空请求头，例如 `X-LX-Open-API: 1`。也可以通过系统注册的 `starkylx://player/togglePlay` 或 `starkylx://player/skipNext` 控制播放。

</details>

<details>
<summary>从源码运行、测试和打包</summary>

项目使用 Electron、Vue 3 和 TypeScript。请准备 Node.js 22 或更高版本和 npm 8.5.2 或更高版本。

```sh
git clone https://github.com/starkyYourEyes/lx-music-desktop.git
cd lx-music-desktop
npm ci
npm run dev
```

用 `npm run lint` 检查代码风格，`npm test` 运行类型检查和默认测试。单独运行的 Electron 和打包测试见[测试说明](./build-config/TESTS.md)。

在 Windows x64 上运行以下命令即可生成两种 EXE。**构建前请移走需要保留的产物，`npm run build` 会清空 `dist/` 和 `build/`。**

```sh
npm run build
npm run pack:win:setup:x64
npm run pack:win:portable:x64
```

产物写入 `build/`。自动化打包和安装验证步骤见 [Windows x64 工作流](./.github/workflows/windows-x64.yml)。在 macOS 和 Linux 上可分别运行 `npm run pack:mac` 和 `npm run pack:linux`。

</details>

## 反馈问题

先在 [Issues](https://github.com/starkyYourEyes/lx-music-desktop/issues) 搜索相同问题。提交时请写明系统、应用版本、复现步骤、预期和实际结果。附上截图或日志前，请遮住账号、Cookie、连接码和私人路径。

## 许可证与来源

本项目基于 [lyswhut/lx-music-desktop](https://github.com/lyswhut/lx-music-desktop) v2.12.1，感谢原作者及贡献者。后续修改和发布由 starkyYourEyes 负责。上游版本及音频功能的来源见 [UPSTREAM.md](./UPSTREAM.md)。

代码按 [Apache License 2.0](./LICENSE) 发布，补充协议与第三方许可证见 [licenses/](./licenses/)。

[GD 音乐台](https://music.gdstudio.xyz/) 提供播放接口，客户端每 5 分钟最多请求 50 次。参数和音质处理参考 [Morpheus799/gdstudio-repo](https://github.com/Morpheus799/gdstudio-repo)。使用时请遵守[接口说明](https://music-api.gdstudio.xyz/api.php)中的学习参考、署名和非商业使用要求。
