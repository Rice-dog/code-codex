# Code-Codex v0.7.26

## 中文

自 v0.7.23 以来的更新

- **Windows 热更新**。优先在发起更新的 Codex 窗口加载新版，保留正在运行的任务。旧版未提供窗口信息时，仍会核对窗口归属。
- **更新进度**。版本号弹窗分别显示文件安装和新版加载状态。确认新版界面就绪后才显示更新完成，未确认时可查看诊断信息。
- **开机自启**。在顶部菜单打开“开机自启 Codex”，登录 Windows 时由 Code-Codex 启动 Codex，避免重复启动。关闭开关会同时关闭两者的登录自启，当前会话保持运行。

点击文件树右下角的版本号更新，或下载 `CodeCodex-0.7.26-x64-setup.exe`。本次在 Windows 11 验证了原窗口热更新，Windows 10 仍待实机确认。

## English

Changes since v0.7.23

- **Live updates on Windows**. The new version targets the Codex window that started the update and preserves running tasks. Upgrades from older versions still verify window ownership when the initiating port is unavailable.
- **Update progress**. The version popover distinguishes file installation from activation. It confirms completion only when the new interface is ready and provides diagnostics if activation cannot be confirmed.
- **Login startup**. Enable **Start Codex at login** in the top menu to launch Codex through Code-Codex once at sign-in. Turning it off disables both startup entries and keeps the current session open.

Click the version number at the bottom right of the file tree or download `CodeCodex-0.7.26-x64-setup.exe`. Same-window activation was tested on Windows 11. Windows 10 hardware verification is pending.

[完整变更 / Full changelog](https://github.com/Rice-dog/code-codex/compare/v0.7.23...v0.7.26)
