# 像素伙伴素材规范

`catalog.json` 决定设置页的顺序、英文名 `name`、中文名 `nameZh`、默认角色、输入框上的尺寸和设置页预览偏移。角色 ID 同时是目录名和用户偏好的保存值。现有 `cat`、`claude`、`deepseek`、`chatgpt`、`naiwa` 分别对应 CCat、Crab、Blue Whale、White Dragon、Naiwa。编辑显示名时保留 ID。

```text
catalog.json
characters/
  cat/
    frames.png
    actions.json
  claude/
    frames.png
    actions.json
  deepseek/
    frames.png
    actions.json
  chatgpt/
    frames.png
    actions.json
  naiwa/
    frames.png
    actions.json
sprites.generated.json
```

## 画帧和加动作

1. 交付透明 PNG 帧表，每格 **40 × 32 px**，无格间距、外边距或文字。按从左到右、从上到下的顺序排。以现有角色的第一格为对齐模板。脚或腹底贴着 **y=28** 的边界，最后一排实体像素为 **y=27**。留出动作用的透明区域，例如举钳和喷水。用最近邻缩放查看。
2. 在同目录 `actions.json` 的 `frames` 数组按格子顺序登记帧名。已有角色加帧时可以接在末尾，保留其他帧的格子顺序。
3. 在 `actions` 中给动作安排帧与毫秒时长。例如 `"click": [["spraySmall", 100], ["sprayHigh", 160], ["sprayFall", 150]]`。同一帧可以重复使用。定时帧可选第三列表示竖直位移，单位是素材像素，负值向上。播放器只移动画布，点击区和锚点仍贴着输入框。减少动态效果时不移动画布。
4. 从仓库根目录运行 `python scripts/compile-pixel-companions.py`（需 Pillow）。检查用 `python scripts/compile-pixel-companions.py --check`。提交素材和自动生成的 `sprites.generated.json`。核心和独立插件都读同一角色索引。插件构建直接打包已生成数据。

| 动作 | 播放方式 |
|---|---|
| `rest` | 默认姿势，例 `[["rest"]]` |
| `awake` | 清醒待机时按独立随机间隔播放一遍。任务执行时仍可播放，交互优先，减少动态效果时省略 |
| `blink` | 待机时按清单播放一遍 |
| `click` | 点击后播放一遍 |
| `hover` | 停留达到阈值后播放一遍，可另给 `hoverLeft` 和 `hoverRight` |
| `held` | 长按后保持一帧，或用有毫秒时长的多帧序列循环，松手或取消时结束 |
| `sleep` | 空闲后按帧时长循环，五个角色当前均为留空 650ms、低位 Z 750ms、高位淡 Z 650ms。交互唤醒，减少动态效果时保持首帧 |
| `complete` | 当前对话真实任务成功时播放一遍，当前五只均为 2500 毫秒 |

把对应角色的 `frames.png` 和 `actions.json` 一起交给制图工具，就能指定新动作或让它补画现有动作。增加角色时复制一份目录，修改图与清单并在 `catalog.json` 加唯一 ID。为全新的动作增加触发条件时，在共享 Runtime 的事件入口调用该动作，素材仍放在角色目录。
