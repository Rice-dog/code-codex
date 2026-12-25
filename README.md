# Code-Codex

简体中文 | [English](README.en.md)

<p align="center">
  <img src="crates/launcher/resources/code-codex.ico" alt="Code-Codex 图标" width="96">
</p>

<p align="center">
  <em>为 Codex Desktop 添加本地项目文件树、预览标签页和受限编辑能力。</em>
</p>

<p align="center">
  <a href="https://github.com/Rice-dog/code-codex/releases"><img alt="版本" src="https://img.shields.io/badge/version-0.7.52-blue"></a>
  <a href="LICENSE"><img alt="许可证" src="https://img.shields.io/badge/license-MIT-green"></a>
  <img alt="支持 Windows 10 x64" src="https://img.shields.io/badge/platform-Windows%2010%2B%20x64-0078D4?logo=windows&logoColor=white">
  <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D20-brightgreen">
  <img alt="Rust" src="https://img.shields.io/badge/rust-1.85%2B-orange">
  <img alt="状态" src="https://img.shields.io/badge/status-preview-yellow">
</p>

Code-Codex 是一个非官方社区项目，用来为 Codex Desktop 增加本地项目文件树。它展示了一个 Windows 本地辅助程序、受限工作区 bridge，以及注入式 TypeScript explorer UI，用于文件预览、编辑、导航和文件操作。

> [!IMPORTANT]
> Code-Codex 与 OpenAI 无关

![Codex 中的 Code-Codex 文件树](docs/screenshots/file-tree-conversation.png)

![带语法高亮的 Code-Codex 代码预览](docs/screenshots/code-preview.png)

当前版本 **v0.7.52** 改进「X新闻」翻译和已读提醒，修复启动动画淡出回跳，并支持在任务运行时进行现场兼容检测。见[发布说明](releases/README.md)。

在插件市场的「开发工具」启用「X新闻」，点击分享左侧的心跳图标添加 X 账号。无需登录或 API Key。每分钟尝试查询一次，保留近三天已获取的公开动态。公开页面可能延迟或缺帖。

有新版可升级时，版本号右侧显示低调的绿色小箭头；已是最新版时不显示箭头。






## 安装方式一：直接下载 EXE

推荐从 [GitHub 最新 Release](https://github.com/Rice-dog/code-codex/releases/latest) 下载安装包；[`releases`](releases/) 保留对应构建资产：

运行环境要求：Windows 10 版本 2004（build 19041）或更高版本、x64，
并已安装官方稳定版 Codex/ChatGPT Desktop。

- 推荐：`CodeCodex-0.7.52-x64-setup.exe`
- 备选：`CodeCodex-0.7.52-x64.msi`
- 便携包：`CodeCodex-0.7.52-x64.zip`
- 独立卸载程序：`Uninstall-CodeCodex.exe`

可以用下面的命令校验下载文件：

```powershell
Get-FileHash .\CodeCodex-0.7.52-x64-setup.exe -Algorithm SHA256
```

然后和 [`SHA256SUMS.txt`](releases/SHA256SUMS.txt) 中的值对比。

如果已经安装官方 Codex Desktop，安装器会检查当前用户和公共桌面的快捷方式：
优先使用指向官方 Codex 的快捷方式，也可接管用户创建的 `Codex`、`ChatGPT`
快捷方式，或指向 `Codex.exe` / `ChatGPT.exe` 的重命名快捷方式。原快捷方式会备份，
卸载时恢复。本版始终创建独立的 `Code-Codex` 桌面快捷方式：有原生入口时两个入口并存，
没有原生入口时使用独立入口；有效记录中的原生入口丢失也可以修复。安装完成页显示主入口路径。
v0.5.21 及更早公开版采用找不到原生入口时才创建独立入口的策略。


### 安装器欢迎页检查更新

欢迎页用一行显示检查进度及结果。发现新版时显示版本号和默认勾选的下载选项；取消勾选则安装此安装包自带版本。已是最新版、离线或检查失败时继续使用自带版本。有新版且勾选后，安装器先下载并核对来源、文件大小与 SHA-256，再启动新版安装；成功后尝试更新原来保存的 setup 文件。网络故障不代表安装包损坏；下载或完整性校验失败会明确提示，不执行未通过校验的文件。

### 集中目录与自定义安装

EXE 使用紧凑白色品牌向导：客户区宽度保持720逻辑像素，整体窗口宽高比为3∶1.8，按实际屏幕 DPI 绘制文字和按钮，品牌图保持比例：Welcome → License Agreement → Installation Folder → Installing → Finish。阅读并同意 MIT 协议后，进入目录页；勾选 Custom installation 展开地址栏，点击 Install 后在同一窗口连续安装，成功后点击 Finish 关闭。默认 `%LOCALAPPDATA%\Programs\Code-Codex`，也可选择其他固定本地盘中的专用文件夹。已安装时更新沿用该目录；本版及以后版本的应用内自动更新在同一品牌窗口直接显示 Installing → Finish，跳过欢迎、协议和目录页。旧公开版 v0.4.4 首次升级到本版会显示完整向导，沿用原目录；这是预期兼容流程，尚未实际执行该旧版升级测试。需要搬迁时先普通卸载保留数据，再安装到新目录，安装器会复制保留的数据并保留原来源。MSI 可使用 `msiexec /i CodeCodex-0.7.52-x64.msi INSTALLFOLDER="D:\Apps\Code-Codex"` 指定目录。

- `versions/`：不可变程序版本；`integration/`：快捷方式与安装事务。
- `data/`：文件树设置、插件参数与用户图片/视频；官方 Codex 账号、聊天、项目文件仍由官方客户端管理。
- `plugins/<类别>/<插件ID>/<版本>/`：校验后的下载代码及默认素材。
- `logs/runtime/`：最近十次运行，每次最多5MiB；`logs/diagnostics/`：失败与自检报告；`logs/install/`：最近十次安装过程；`logs/update/`：更新日志目录（当前更新事件主要记录在运行日志）。
- `temp/`：安装后更新和处理临时文件；`backups/`：迁移记录。首次解包及目录不可用时，系统临时目录可作为应急落点，并在诊断中说明。

选择专用文件夹，避免系统目录、盘根目录、网络目录和链接目录。普通卸载默认保留设置、插件、素材与日志；明确选择清除时删除本产品已知数据目录，目录中不属于 Code-Codex 的其他文件保留。插件资源、程序安装及日志可能独立增长，运行日志限额不代表整个文件夹的容量上限。

EXE 成功安装后保留当前版本与实际上一版，安全清理更旧的程序版本。正在使用、锁定、路径无法确认或含未知文件的版本保留，并在安装日志的 `versionRetention` 中记录原因；不终止会话以清理空间。MSI 继续使用 Windows Installer 的版本管理。

## 安装方式二：从源码生成 EXE

环境要求：

- Windows 11 x64。
- Rust，并安装 MSVC toolchain。
- Node.js 20.19 或更高版本。
- Visual Studio Build Tools，包含 Desktop C++。
- 如果要生成 MSI，还需要 .NET SDK。

生成 release EXE 文件：

```powershell
./scripts/build.ps1 -Configuration Release
```

生成结果会写入 `target/release/`，包括：

- `code-codex.exe`
- `code-codex-launcher.exe`
- `Install-CodeCodex.exe`
- `Uninstall-CodeCodex.exe`
- `code-codex-setup.exe`
- `code-codex-shim.exe`
- `code-codex-shortcut.exe`
- `code-codex-uninstall.exe`

生成可下载的 setup EXE、MSI 和 ZIP：

```powershell
./scripts/package.ps1 -Version 0.7.52
```

生成结果会写入 `releases/`。

## 所有插件按需下载

Preview Market 提供 Appearance、File Preview、Tools 三类独立下载插件。核心安装包保留文件树、基础文本预览与编辑、市场和设置框架、权限检查与运行日志；插件的实际渲染、预览、启动播放器和工具实现不再内置。

打开 Preview Market，先点击 **Download**；下载和校验完成后点击 **Enable**，即可在当前 Codex 窗口使用，无需重启。下载不会自动启用插件或打开设置。参数按钮在完整插件包可用后使用；UI Surface Opacity 仍要求先实际启用一个背景插件。

插件代码与必需资源来自本项目 GitHub Release。下载、缓存和每次载入都根据核心内置目录核对文件大小与 SHA-256；不能通过市场安装任意第三方脚本。插件目录按三类归档：

```text
releases/plugins/
├── appearance/
│   └── particle-image/       # 插件主 JS、manifest、说明及默认图片
├── file-preview/
│   └── office-preview/       # 预览代码及本地 Worker/WASM 等资源
└── developer-tools/
    └── git-history/          # 只读 Git 工具实现
```

每个插件的文件夹名称使用稳定英文 ID，代码、样式和必需资源留在该插件目录内。GitHub Release 资产仍使用唯一文件名；`releases/release-assets.json` 映射文件名、本地分类路径和 SHA-256。

缓存位于 `<安装目录>\plugins\<类别>\<插件ID>\<插件版本>`（未迁移的旧版仍使用 `%LOCALAPPDATA%\CodeCodex\plugin-cache`）。正常升级和普通卸载保留缓存，未变插件可离线复用；旧的有效分类前目录或平铺缓存先校验再迁移。原有参数、启用偏好、个人图库和用户视频保留。Installed 仅表示缓存完整；当前窗口尚未校验载入时，按钮显示 Enable，保存偏好不会因此被清空。此前内置的预览、工具及三种外观功能首次使用新独立包时需要下载；已有背景只在所需包或素材变化、缺失或损坏时重新下载。

Particle Image 默认提供 **6 张原图**，Pixel Sculpt 默认提供 **3 张原图**，随对应背景插件下载。首次使用自动导入，已有相同图片不重复添加，个人图片和播放选择保留；用户删除默认图片后，重新打开不会自动恢复。这些图片没有加入核心安装包。

Codex Startup Transition 的播放器也需下载。核心只保留很小的早期加载入口，在官方等待画面读取已校验的启动插件和所选背景缓存，不联网、不等待文件树挂载。缺包或损坏时跳过动画并记录原因，Codex 正常继续启动。用户视频保存在 `<安装目录>\data\media\startup`，浏览器 IndexedDB 作为播放缓存；安装包和插件包不自带官方宣传视频。

离线安装保留上述目录及插件的全部资源，再运行该版本 `code-codex.exe plugins --import-dir "releases目录"`；也可指定 `plugins`、分类目录或单个插件目录。命令仅导入内置目录信任的完整资产，不自动启用插件。当前没有独立插件更新或卸载管理页。

README 的 `docs/screenshots/` 功能说明截图继续保留在 GitHub，不再随 EXE、MSI 或 ZIP 分发；它们与插件默认图库素材不同。查看完整截图可访问仓库 README。安装器不会自动预下载所有插件，本地生成的包须发布匹配的 GitHub 资产后，其他用户的 Download 才可用。

### 升级注意事项

EXE/ZIP 用户可在原安装目录直接升级，不需要先卸载；设置、原素材和校验匹配的插件缓存保留。MSI 所有权安装不能由在线下载的 standalone EXE 覆盖，请继续使用 MSI/Windows Installer 流程。当前官方会话没有可信调试端口时，安装会保留成功结果并提示重新从 Code-Codex 启动器打开；不自动关闭当前聊天。旧版菜单失效时可手动下载完整 EXE 安装包。历史版本直升与真实 MSI 升级尚未完成全矩阵验证。

## 卸载

每一种安装方式都会包含由源码构建出的卸载程序：

- 下载安装包或 ZIP 安装后，`Uninstall-CodeCodex.exe` 会位于
  `%LOCALAPPDATA%\Programs\Code-Codex`。
- 从源码构建时，`Uninstall-CodeCodex.exe`、`Uninstall-CodeCodex.ps1` 和
  `Finalize-Uninstall.ps1` 会位于 `target/release/`。

卸载采用与安装器相同的品牌向导，确认后删除，完成后点击 Finish。运行 `Uninstall-CodeCodex.exe` 即可恢复安装前的桌面快捷方式，并移除
Code-Codex 文件。本地维护构建卸载时同时删除自建的受管 `Code-Codex` 桌面快捷方式；
已被用户改为其它程序的入口不会覆盖或删除，冲突会保留恢复状态。MSI 安装也可以从 Windows
**已安装的应用** 中卸载。

## 功能

### 核心功能

- Codex 顶部 Help 右侧增加 Code-Codex 菜单，可显示或隐藏文件树、打开预览市场、检查更新并访问项目 GitHub 仓库。
- Codex 侧边栏中的本地工作区文件树。
- 支持从 Windows 文件资源管理器将文件和文件夹复制拖入工作区根目录或文件树中的文件夹。
- 右键菜单支持新建、重命名、删除、复制路径、在资源管理器中显示和刷新。
- 支持在文件树中拖拽移动文件和文件夹。
- 位于对话旁边的主窗口文件标签页。
- 基础文本预览、语法高亮与受限编辑；Markdown 渲染由独立预览插件提供。
- 代码预览与编辑支持语法着色缩略图、点击/拖拽/滚轮/键盘导航及可保存开关。窄窗自动隐藏；缩略图位于唯一的最右侧滚动条左侧，透明视口块按悬停和滚动活动显示。
- 本地 bridge 仅执行受限的工作区操作。

### 全局语言与自定义背景

欢迎页按系统语言预选中文或英文，安装后可在 Code-Codex → 语言子菜单切换；插件名称、参数与普通界面跟随全局中英文语言设置。技术错误与诊断日志统一英文。Custom Background 支持导入本地图片/视频、逐素材位置/缩放/旋转与外观参数、重置当前素材；与 UI Surface Opacity 共存，设置预览跟随当前背景视频进度，打开面板不重新加载背景。

### 插件

- Preview Market 分为 Appearance、File Preview 和 Tools 三类，打开时默认显示 Appearance。
- File Preview 可独立下载并启用 Markdown、CSV、图表、图片、视频、PDF、音频、Jupyter Notebook、Office 和 3D 模型预览；所有处理都在本地完成。
- Appearance 包含十二种动态背景、Custom Background、Transparent Background、UI Surface Opacity 和 Codex Startup Transition，均先下载再启用。
- Tools 中的 Git History 下载启用后，以只读方式显示当前分支、提交记录、变更文件和带颜色的逐文件 diff，不执行仓库写入操作。

### 更新与兼容

- 点击文件树底部的版本号，或在 Code-Codex 菜单中选择 **Check for Updates…**，可通过 GitHub 检查最新发布的稳定版本。
- Codex Startup Transition 可选择视频或 13 种背景来源，包括浅海来信、ASCII Tiles、Custom Background、Particle Image 和 Pixel Sculpt；来源副本独立于普通背景，等待真实首帧和原生界面就绪后按设置退场。
- 启动失败时显示具体失败阶段、稳定支持代码和处理建议，并可复制或打开本地脱敏诊断报告。
- Codex 软件包版本仅作为诊断信息；未来版本不再受固定版本白名单限制，而是通过实时协议和 DOM 结构检查。

## Preview Market 插件

“预览市场”入口位于 Code-Codex 文件树底部。插件面板按 **Appearance**、**File Preview**
和 **Tools** 分类显示，打开时默认进入 Appearance；选择分类后只显示该分类的插件。

### 文件预览插件

![Code-Codex 交互式 glTF 和 GLB 3D 模型预览](docs/screenshots/gltf-preview.png)

File Preview 分类可按需独立下载并启用 Markdown、CSV、图表、图片、视频、PDF、音频、Jupyter
Notebook、Office 文档和 glTF 3D 模型预览，所有预览处理都在用户电脑本地完成。

3D 模型预览插件为 `.gltf` 和 `.glb` 文件提供交互式视图，支持旋转、平移、缩放、
适配/重置视图、参考网格和动画控制。

### 外观插件

「流体字符」将流动的液面绘成 ASCII 字符，支持鼠标扰动、字符和开场参数，也可用作启动背景。代码独立实现，视觉参考 [React Bits Pro · Liquid ASCII](https://pro.reactbits.dev/docs/components/liquid-ascii?browse=components)。

“浅海来信”提供可交互水面、十种海洋生物模型、横向生物选择栏、自动/低/中/高画质档位及随机海洋奇遇。收集全部奇遇后可筛选后续事件；整体重置恢复默认参数和居民，清除生物是独立操作。它也可用作启动背景。

Canvas 背景统一使用独立 Worker，发光地平线使用浏览器合成动画，Custom Background 保留原图片/视频播放，减少官方菜单和按钮造成的绘图阻塞。GPU、驱动和输入交付仍共享系统资源，不保证任意设备始终满帧。黑洞整体淡入，像素雕塑用方块落定开场，粒子图像修复源图闪现并加入渐入。

置顶插件会出现在文件树底栏，可直接打开对应参数；UI Surface Opacity 可同时调节市场和参数面板，并覆盖变更卡片、文件树图标及新对话工作区栏等底板。


![Code-Codex 粒子图像背景外观插件](docs/screenshots/particle-image-background.png)

“粒子图像背景”外观插件可将本地选择的图片转换为覆盖 Codex 的动态灰度粒子场。图片库支持
按顺序自动切换、流畅变形、逐图位置与缩放、直接输入数值，以及可调的流动、指针、Source
和渲染参数。“透明背景”作为另一个独立的外观插件提供。粒子图片及设置仅保存在用户本机的
Codex 配置中。粒子汇聚开场支持开关、时长、汇聚范围与独立重播；启动遮罩结束后才重播主页背景的开场。

![Code-Codex 黑洞背景外观插件](docs/screenshots/black-hole-background.png)

“黑洞背景”外观插件复用同一套全窗口背景表面，并提供可调的光线步进黑洞、时间累积和辉光效果。
渲染质量参数已固定在程序内部并对用户隐藏，以保证一致的使用体验。启用时会将 Codex 的真实外观设置自动切换为深色；停用时会恢复用户之前的外观设置。

![Code-Codex 发光地平线背景外观插件](docs/screenshots/glow-horizon-background.png)

“发光地平线背景”外观插件可在整个 Codex 窗口中显示交互式发光地平线，支持上、下、左、右
四个方向，以及滚轮变形、惯性与回弹、开场动画和辉光颜色调节。设置面板跟随全局语言设置。
启用插件时会自动将 Codex 切换为深色外观，停用时会恢复此前的外观设置。

![Code-Codex 天境云隧道背景外观插件](docs/screenshots/heavenly-cloud-background.png)

“天境云隧道背景”外观插件可在整个 Codex 窗口中显示无需纹理的实时光线步进云隧道，支持调节
前进速度、光雾密度、湍流强度、隧道半径、光谱偏移、指针引导、开场动画和三档渲染质量。
设置面板跟随全局语言设置，并复用其他 GPU 背景插件的自动深色外观与停用恢复机制。

![Code-Codex 极光电离层背景外观插件](docs/screenshots/aurora-ionosphere-background.png)

“极光电离层背景”外观插件可在整个 Codex 窗口中显示运行时生成的体积极光光幕和程序化星空。
插件保留原效果的三阶段 WebGL 渲染、自适应质量和电影式揭示，并在中英文二级设置面板中提供
电离层场、开场顺序、渲染质量和动画状态等参数。

![银河光场背景](docs/screenshots/milky-way-background.png)

Milky Way Background 外观插件可在整个 Codex 窗口中显示五色谐波光场。中英文二级设置面板
支持分别调节五种颜色，以及流动速度、波动幅度、频率、缩放、旋转、亮度和开场动画。
插件采用单阶段 WebGL 渲染，隐藏时暂停绘制，支持暂停、重播和减少动态效果。
启用时自动切换为 Codex 深色外观，停用时恢复此前设置。所提供的效果项目根据
Almina（@Code4_11）的“Milky way”部分参考片段重建。

![Layered Mountain Background 层叠山峦背景](docs/screenshots/layered-mountain-background.png)

Layered Mountain Background 在整个 Codex 窗口中呈现动态层叠山峦、暖色逆光和雾气，提供反向漂移、山体形态、曝光、渲染比例、质量、暂停与重置等中英文控制；约 3 秒的柔和开场会由远及近显现山峦，支持重播并在减少动态效果模式下跳过；插件采用双阶段 WebGL 2 渲染和紧凑山脊图集，启用时自动切换深色外观，停用时恢复此前设置。

![Cloud Train Background 云海列车背景](docs/screenshots/cloud-train-background.png)

Cloud Train Background 在整个 Codex 窗口中呈现云海、蒸汽列车与桥梁，右侧中英文设置面板可调节行进速度、缩放、云层细节、拖影、色相、色温及天空／烟雾／列车染色，并支持暂停和重置；开场动画会按景深从远到近在原位逐层淡入，可调整开关、时长（0.5～10 秒）和羽化宽度并支持重播，默认 3 秒且在减少动态效果模式下跳过；启用插件时沿用原生深色外观，停用时恢复此前设置。

#### Pixel Sculpt Background

![Pixel Sculpt Background 立体像素浮雕背景](docs/screenshots/pixel-sculpt-background.png)

在 Preview Market 中启用，将图片转换为可交互的立体像素浮雕背景。右侧中英文二级面板可调整像素形状、浮雕深度、鼠标波纹、颜色、位置和旋转；支持本地图片库、排序与自动变形切换。启用时切换原生深色外观，停用后恢复之前的设置。

#### Blinking Squares Background

![Blinking Squares Background 闪烁方块背景](docs/screenshots/blinking-squares-background.png)

Blinking Squares Background 在整个 Codex 窗口中显示从选定边缘逐渐变密的独立闪烁方块。中英文设置面板可调节方向、密度、闪烁、颜色、鼠标余迹、点击脉冲、键盘随机波纹的数量上限与满额冷却时间、开场动画及画质；支持暂停和重播。启用时自动切换深色外观，停用后恢复之前的设置。

### 工具插件

Git History 位于 Tools 分类中，以只读方式显示当前分支和提交记录。进入提交节点后可查看变更文件，
点击文件名会在主对话区域打开带绿色新增、红色删除和紫色区块定位信息的 diff 标签页。

## 仓库结构

```text
crates/
  cdp-client/          Chrome DevTools Protocol 客户端
  context-resolver/    Codex task / workspace 上下文解析
  launcher/            Windows 启动器和 Codex 集成逻辑
  workspace-service/   文件列表、预览、修改、设置和 watcher 代码

packages/
  explorer-ui/         注入式 TypeScript explorer UI

installer/src/         安装/卸载源模板及共享片段（生成独立 worker）
resources/             Bridge、语言域、插件源定义、不可变分发锁及受管资产合同
scripts/               构建和打包辅助脚本
releases/              已生成的可下载安装包
```

## 说明

通过 Code-Codex 启动时若原版 Codex 已打开，会提示是否关闭并通过 Code-Codex 重新打开，并提醒正在运行的任务和未保存的内容可能中断。可勾选“以后自动执行”，取消或关闭弹窗则保留当前会话；正常退出超时不会强制终止。授权撤销与验证边界见[启动冲突恢复](docs/startup-conflict-recovery.md)。

顶部 **Code-Codex** 菜单中的“开机自启 Codex”统一控制登录启动。开启后由 Code-Codex 启动 Codex，关闭后两者都不再随登录启动。操作不会关闭当前会话。详见[登录自启](docs/login-startup.md)。

`target/`、`node_modules/`、`dist/`、`artifacts/` 等生成目录会被 Git 忽略。源码包含 Rust 单元/集成测试、scripts 下的浏览器与 PowerShell 验证，以及 `.github/workflows/architecture.yml` 的公共合同检查。Windows 原生窗口、官方客户端和 Office 等能力需要在具备相应环境时单独验收。

## 许可证

核心采用 [MIT](LICENSE)。可选局域网远控原生程序基于 Aspia，采用 GPL-3.0-or-later，对应源码和许可证见[远控指南](docs/lan-remote.md)。第三方效果的来源、修改内容和许可证边界见[第三方声明](THIRD_PARTY_NOTICES_ZH_CN.md)。


开发时，UI组合位于 `packages/explorer-ui/src/app/`，类型合同、基础生命周期、领域控制器、插件宿主和公共组件分别位于 `contracts/`、`core/`、`features/`、`plugin-host/`、`components/`。根入口兼容导出不承载新功能。独立插件按 `resources/plugin-definitions.json` 和分发锁复用校验过的资产；应用升版不自动改变插件独立版本/tag。实际插件源码变化需显式重建并审核字节身份。

结构检查：`node scripts/check-architecture.mjs`；合同测试：`node --test scripts/test-refactor-contracts.mjs scripts/test-plugin-publication.mjs`；原生测试：`cargo test --workspace --locked`。生成 worker 后运行 `node scripts/generate-installer.mjs` 和 `scripts/check-worker-protocol.ps1`；生成文件应通过源模板修改。

启动动画的插件来源新增 ASCII Tiles Background 与 Custom Background，后者只读当前选中图片/视频及参数。市场卡片右上角支持分类内置顶，按置顶先后排序并保存。Pin图形采用50%不透明度；新资源按catalog中的精确tag发布。
