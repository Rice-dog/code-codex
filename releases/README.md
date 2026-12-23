# Code-Codex v0.7.44

## 中文 · 自 v0.7.26 以来

**新增「X新闻」**。在插件市场的「开发工具」中启用，点击对话右上角、分享按钮左侧的心跳图标，即可添加想关注的公开 X 账号。

- 无需登录 X 或填写 API Key。启用后约每分钟查询一次，保留最近三天收集到的动态。同一条动态不会重复收集或提醒。公开时间线可能延迟或缺帖。
- 点击头像查看该账号的动态，长按拖动调整顺序。点开单条消息可在译文与原文之间切换。新增账号后，头像加载时会显示转圈提示。
- 面板显示上次查询时间。新消息提醒在鼠标悬停时保留，移开后自动收起。

**桌面体验与兼容性**

- **文件树与预览**　修复切换对话时文件树短暂跳到右侧，以及工作区重连后文件预览偶发失败的问题。Markdown 只读预览支持打开本地文档和跳转到页内标题。
- **启动与更新**　修复旧窗口已退出却仍报进程身份变化的问题，减少启动动画中途露出工作区和侧栏闪暗的情况。
- **背景显示**　改善新版 Dot 初始化页、对话摘要标题及功能页的背景透明效果，优化「浅海来信」批量检测。
- **手动兼容检测**　显示等待原因，补充页面遮罩、插件市场交互和背景检查。单项出错后继续检查后续项目，结果提示保留更久。

**更新方式**　点击文件树右下角的版本号检查更新，或下载 [Windows x64 安装程序](https://github.com/Rice-dog/code-codex/releases/download/v0.7.44/CodeCodex-0.7.44-x64-setup.exe)。插件由市场按需下载，无需手动复制脚本。

## English · Changes since v0.7.26

**Introducing X News**. Enable it in the plugin market under Developer Tools. Click the pulse icon to the left of Share in the chat header to add public X accounts.

- No X sign-in or API key is required. While enabled, X News checks roughly once a minute and keeps three days of collected posts. Previously collected posts do not trigger duplicate entries or alerts. Public timelines may be delayed or incomplete.
- Select an avatar to browse that account’s posts, or hold and drag to reorder accounts. Open a post to switch between the translation and original. A spinner appears while a newly added avatar loads.
- The panel shows the last check time. Hover to keep a new post notification open, then move away to dismiss it automatically.

**Desktop and compatibility improvements**

- **File tree and previews** — Fixed a brief jump to the right when switching chats and intermittent preview failures after workspace reconnection. Read-only Markdown previews now support links to local documents and headings.
- **Startup and updates** — Fixed a process identity error after the previous window had exited. Reduced early workspace exposure and sidebar dimming during startup playback.
- **Backgrounds** — Improved transparency on Dot onboarding, Summary headings and secondary pages. Optimized batch checks for Shallow Ocean Letters.
- **Manual compatibility checks** — Added waiting reasons and expanded checks for overlays, market interactions and backgrounds. Later checks continue after an individual failure, and results stay visible longer.

**Update** via the version number at the bottom right of the file tree or download the [Windows x64 installer](https://github.com/Rice-dog/code-codex/releases/download/v0.7.44/CodeCodex-0.7.44-x64-setup.exe). The plugin market downloads the required assets on demand.

[插件资源 / Plugin assets](https://github.com/Rice-dog/code-codex/releases/tag/plugin-assets-2026-12-22) · [完整变更 / Full changelog](https://github.com/Rice-dog/code-codex/compare/v0.7.26...v0.7.44)
