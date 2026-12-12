# Code-Codex v0.7.20

相比 v0.7.18 的累计更新

- **适配新版 Codex 界面** 修复自定义背景下聊天、Dot 和插件页顶部的灰黑遮罩，调整 Dot 编辑面板和侧栏功能页的背景。多个窗口同时打开时，文件树保持连接原窗口。
- **修复月海地出场景加载** 空间站模型加载失败时，地球和月面仍可显示。临时加载失败会有限重试，切换背景后停止旧场景的加载。
- **更新进度更准确** 区分安装完成和新版生效，减少安装成功后仍提示重复更新的情况。新版生效后显示更新介绍，并修复升级后新插件的首次定位。
- **像素伙伴有了待机小动作** 五位伙伴会随机做出各自的小动作。任务运行时保持清醒，任务结束且没有输入后才开始计算睡眠时间。
- **兼容检测结果更清楚** 补充侧栏页面、Dot 编辑和背景遮罩检查。报告区分实际窗口验证、隔离测试和待验证项，方便定位受影响的功能。

已安装用户可点击文件树右下角版本号检查更新，或下载下面的 Windows 安装包。

## English

Cumulative changes since v0.7.18.

- **Support for the new Codex layout** Removed dark bands over custom backgrounds in chats, Dot, and Plugins. Adjusted backgrounds in the Dot editor and sidebar pages. The file tree stays attached to its original window when another window opens.
- **More reliable Lunar Earthrise loading** Earth and the lunar surface can still render if the space station model fails to load. Temporary failures get limited retries, and switching backgrounds stops loading the old scene.
- **Clearer update progress** Installation and activation are tracked separately to avoid repeated install prompts. Release notes appear after activation, and the market can locate newly added plugins on first visit after an upgrade.
- **New idle gestures for Pixel Companions** All five companions have their own random idle gestures. They stay awake during tasks. The sleep timer starts after work finishes and input stops.
- **Clearer compatibility reports** Added checks for sidebar pages, the Dot editor, and background overlays. Reports distinguish live window checks, isolated tests, and items still awaiting verification.

Existing users can click the version in the file-tree footer or download a Windows installer below.

感谢 @xijiahe172-art 在 #98 中贡献月海地出修复。 / Thanks to @xijiahe172-art for the Lunar Earthrise fix in #98.

[v0.7.18 → v0.7.20](https://github.com/Rice-dog/code-codex/compare/v0.7.18...v0.7.20)
