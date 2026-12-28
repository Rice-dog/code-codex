## Code-Codex v0.7.61

### 中文

- **Windows 热更新**　根据发起更新的窗口识别接管目标，减少其他进程干扰。安装后若未确认新版已运行，运行信息会保留激活结果，方便排查版本号未变化的问题。
- **消息发送**　后台额度查询暂时失败时，已授权且满足使用条件的会话可以继续手动发送。正在运行的任务沿用原连接。
- **兼容检测**　补充窗口接管、凭证续期和后台查询异常场景，便于在客户端更新后定位问题。

**更新方式**　点击应用内版本号检查更新。已启用的插件会自动更新并保留设置。首次安装请下载 **CodeCodex-0.7.61-x64-setup.exe**，另提供 MSI、ZIP 和 SHA256SUMS.txt。

### English

- **Windows hot updates** identify the window that started the update more reliably when other processes are present. If the running version cannot be confirmed, Runtime Information retains the activation result for troubleshooting.
- **Message delivery** allows manual sends during temporary quota lookup failures when authorization and usage requirements are met. Running tasks keep their existing connections.
- **Compatibility checks** now cover additional window handoff, credential renewal and background query failure scenarios.

**Updating**　Click the version number in the app to check for updates. Enabled plugins update automatically and retain your settings. For a new installation, download **CodeCodex-0.7.61-x64-setup.exe**. MSI, ZIP and SHA256SUMS.txt are also available.

[完整变更 / Full changelog](https://github.com/Rice-dog/code-codex/compare/v0.7.59...v0.7.61)
