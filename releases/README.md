## Code-Codex v0.7.59

### 本次更新（相较 v0.7.53）

- **X新闻** 现在会追踪作者在自己帖子下的连续回复。主页仍按分钟查询，新帖发布后的前五分钟会更频繁地检查后续内容。已收录的帖子不会重复提醒。实际可见内容取决于 X 的公开页面。
- **文件树** 在长时间待机、窗口重新获得焦点或连接恢复后，会尝试恢复意外脱离的文件树。手动关闭的文件树保持关闭。
- **热更新** 允许正在执行的任务继续使用原连接。交接完成后，空闲的旧服务会退出，减少后台残留。改进 Windows 目录占用，降低无关文件夹重命名失败的概率。
- **侧聊与兼容检测** 修复使用 `/side` 后主对话工具栏入口消失的问题，补充侧聊开关、文件树恢复和连续热更新检查。

**更新方式**　点击应用内版本号检查更新。升级后，已启用的插件会自动获取对应版本，保留原有设置及 X新闻订阅。首次安装推荐下载 **CodeCodex-0.7.59-x64-setup.exe**。另提供 MSI、ZIP 和 SHA256SUMS.txt。

### What's new since v0.7.53

- **X News** now follows replies authors add to their own posts. Profiles are checked every minute, with more frequent follow-up checks during the first five minutes after a post appears. Saved posts do not trigger duplicate alerts. Coverage depends on what X makes publicly accessible.
- **File tree** recovers if it becomes detached after sleep, when the window regains focus or when the connection returns. A tree you closed stays closed.
- **Hot updates** keep running tasks on their existing connection. Idle services exit after handoff. Improved Windows directory sharing also reduces conflicts when renaming unrelated folders.
- **Side chat and compatibility** keep the main conversation toolbar available when using `/side`. Checks now cover opening and closing side chat, file tree recovery and consecutive hot updates.

**Updating**　Click the version number in the app to check for updates. Enabled plugins update automatically and keep your settings and X News subscriptions. For a new installation, download **CodeCodex-0.7.59-x64-setup.exe**. MSI, ZIP and SHA256SUMS.txt are also available.

[完整变更 / Full changelog](https://github.com/Rice-dog/code-codex/compare/v0.7.53...v0.7.59)
