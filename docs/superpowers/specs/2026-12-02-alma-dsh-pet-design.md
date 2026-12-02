# alma-dsh-pet v1 设计文档

> 日期：2026-12-02 ｜ 状态：已与 Nightide 确认 ｜ 参考：[PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)

## 1. 目标

做一个住在 macOS 桌面上的透明置顶小窗桌宠，角色直接用 dsh-pet 的"鲸鱼女仆"素材，并且**接上 Alma**：情绪联动、会话有新回复时冒泡 + 系统通知、睡觉双向同步、点击跳转对话。

v1 的验收标准：

1. 桌面上有一只待机会呼吸、会随机做小动作、能拖拽甩抛撞边反弹的桌宠
2. Alma 的情绪变化会在 5 秒内反映到桌宠的动作倾向上
3. 任意 Alma 会话有新回复，15 秒内桌宠庆祝 + 头顶冒泡 + macOS 通知，点一下能跳到那个会话
4. 右键"睡觉"会让 Alma `alma sleep`，桌宠进入睡眠循环；点它一下两者一起醒
5. Alma 没在跑的时候，桌宠依然是一只正常待机的桌宠

## 2. 范围

**做**：透明置顶窗、视频动画播放（加权播放列表、无缝衔接）、拖拽/甩抛/反弹/挤压物理、点击回应、右键菜单、托盘、位置大小记忆、开机自启开关、Alma 联动（情绪 / 会话 / 睡觉 / 在线状态）、系统通知、`alma://` 深链跳转。

**不做（留给 v2+）**：在桌宠身上直接聊天、TTS 语音、余额 / 天气 / 待办、多开、pet pack 自定义种类、素材生成链、Windows / Linux 打包、像素级点击命中、事件推送（hook）。

## 3. 技术选型

| 项 | 选择 | 理由 |
|---|---|---|
| 壳 | Electron（独立进程，自带运行时） | Chromium 原生播 VP9-alpha webm，dsh-pet 素材零转换；Node 直接调 `alma` CLI；不依赖 Alma 自身的 Electron |
| 语言 | TypeScript，不上前端框架 | 一个桌宠的渲染层很小，原生 DOM + `<video>` 足够 |
| 构建 | Vite（渲染层）+ tsc（主进程）+ electron-builder（打包 mac arm64） | 常规组合 |
| 测试 | vitest | 纯逻辑模块单测 |
| 素材 | dsh-pet 仓库 `dsh-pet/assets/webm/` 中的 21 段 + `assets/sound/click-duck.wav`，raw 直链拉取 | 用户指定直接用鲸鱼 |

## 4. 与 Alma 的耦合面（只有这些）

桌宠是独立 Electron 应用，**不写入 Alma 的任何文件**，只通过 `alma` CLI（以及一处本地只读 HTTP）读取。耦合点全部收口在 `electron/almaBridge.ts`（调用）和 `src/alma/parse.ts`（解析）：

| 用途 | 命令 | 超时 | 解析失败时 |
|---|---|---|---|
| 情绪 | `alma emotion get` | 2s | 保持上一次情绪；连续 3 次失败视为 `unknown` → 用 neutral 权重 |
| 会话快照 | `alma threads --all --json` | 3s | 跳过本轮，不清空上次快照 |
| 睡眠状态 | `alma fatigue` | 2s | 首行形如 `Fatigue: 8/100 (awake)`；含 `asleep` 判为睡着，其余判为醒着。解析失败 → 当作醒着 |
| 入睡 | `alma sleep` | 2s | 只记录日志，桌宠照样睡 |
| 唤醒 | `alma wake` | 2s | 只记录日志，桌宠照样醒 |
| 在线检测 | `alma status` | 2s | 退出码 0 且 stdout 含 `Alma is running` → 在线；否则发 `alma:offline`。顺带从这行里记下 API 地址给任务状态用 |
| 任务状态（v1.1 加） | `GET {api}/api/threads/<id>/run-status` | 2s | 单个线程失败跳过；全部失败视为本轮无变化。CLI 没有非阻塞等价命令（`alma thread wait` 会卡住），所以这一项直接走本地 HTTP，只读 |
| 跳转会话 | `shell.openExternal("alma://thread/<id>")` | — | — |
| 打开 Alma | `shell.openExternal("alma://thread/new")` | — | — |

深链格式放在 `config.json` 的 `deepLinks` 里，Alma 改格式时只改配置。

找 `alma` 二进制：GUI 启动的 Electron 拿到的 PATH 很短，`which alma` 可能找不到，所以按 **配置 `almaBin` → 环境变量 `ALMA_BIN` → `~/.local/bin/alma` → `/usr/local/bin/alma` → `/opt/homebrew/bin/alma` → `zsh -lc 'command -v alma'`** 的顺序解析（`~/.local/bin/alma` 是 Alma 安装时放的稳定包装脚本，指向 Alma.app 内置的 bun + cli）。找不到 → watcher 用 `OFFLINE_BRIDGE`，每 30s 重试解析，桌宠其余功能不受影响。

## 5. 目录结构

> 实现计划把"纯逻辑"和"碰 DOM / Electron 的代码"分开，前者能进 vitest，后者靠 typecheck + 手动 smoke。`shared/` 同时被主进程（tsc 编译）和渲染层（Vite 打包）引用。

```
alma-dsh-pet/
├─ package.json / package-lock.json
├─ electron-builder.yml
├─ tsconfig.json            # 渲染层 + 测试（DOM lib，noEmit，typecheck 用）
├─ tsconfig.node.json       # 主进程 / preload / shared / src/alma（CommonJS → dist-electron/）
├─ vite.config.mts          # 渲染层构建 + vitest 配置（不用 publicDir，素材走 IPC → blob）
├─ index.html
├─ electron/
│  ├─ main.ts               # 窗口、托盘、系统通知、位置持久化、开机自启、IPC、菜单、pet:read-asset
│  ├─ preload.ts            # contextBridge → window.pet
│  ├─ config.ts             # ConfigStore：userData/config.json 读写
│  └─ almaBridge.ts         # CliAlmaBridge：execFile 跑 alma CLI；resolveAlmaBin 找二进制；run-status 走 HTTP
├─ shared/
│  ├─ types.ts              # PetApi / AlmaEvent / Manifest / PetConfig / Rect / RunStatus / WorkState 等契约类型
│  ├─ manifest.ts           # parseManifest 校验 + allClipNames
│  └─ defaults.ts           # 默认配置 + mergeConfig()
├─ src/
│  ├─ main.ts               # 渲染层入口：装配各模块、接 IPC 事件
│  ├─ global.d.ts           # window.pet 类型 + vite/client
│  ├─ style.css
│  ├─ state.ts              # PetController：状态机 + 拖拽 / 甩抛 / 点击 / 睡眠 / 工作状态 / 事件处理
│  ├─ selection.ts          # 纯函数：pickWeighted / filterAvailable / seededRng
│  ├─ clips.ts              # ClipPlayer：双 <video>，idle 常驻循环，action 按需切入；掉帧诊断
│  ├─ assets.ts             # AssetStore：素材字节 → blob URL（启动时全量预载）
│  ├─ feedback.ts           # 点击即时反馈：Q 弹（WAAPI 动 scale 属性）+ 嘎嘎声
│  ├─ physics.ts            # 纯函数：step / throwVelocity / squashFor
│  ├─ hit.ts                # 鼠标命中（包围盒）→ 通知主进程开关鼠标穿透
│  ├─ bubble.ts             # 头顶气泡（队列、自动消失、可点击）
│  └─ alma/
│     ├─ mood.ts            # 纯函数：classifyMood / effectiveWeights / randomIntervalMs
│     ├─ work.ts            # 纯函数：run-status → thinking / working / waiting；候选线程筛选
│     ├─ parse.ts           # 纯函数：解析 emotion / threads / fatigue / status / run-status 输出
│     ├─ diff.ts            # 纯函数：threads 快照差分
│     └─ watcher.ts         # Watcher 类：轮询调度，依赖注入的 AlmaBridge 接口
├─ assets/
│  ├─ webm/                 # 21 段素材 + LICENSE-dsh-pet.txt（见 §7）
│  ├─ sound/                # click-duck.wav（dsh-pet 的点击音效）
│  ├─ manifest.json         # 动画清单 + 物理参数 + mood 规则 + 音效参数（§7）
│  ├─ icon.png              # 应用图标（logo 放大到 1024）
│  └─ tray.png              # 托盘图标（dsh-pet 的 logo.png）
├─ scripts/
│  ├─ fetch-assets.mjs      # 按 manifest 从 dsh-pet raw 拉素材，跳过已存在
│  └─ dev.mjs               # 起 Vite → 编译主进程 → 起 Electron
└─ test/
   ├─ manifest.test.ts      # manifest 自洽 + 素材文件齐全
   ├─ config.test.ts        # mergeConfig
   ├─ physics.test.ts
   ├─ mood.test.ts
   ├─ selection.test.ts
   ├─ parse.test.ts
   ├─ work.test.ts
   └─ watcher.test.ts
```

## 6. 核心模块

### 6.1 窗口（electron/main.ts）

- `BrowserWindow`：`transparent: true`、`frame: false`、`alwaysOnTop: true`（level `floating`）、`hasShadow: false`、`skipTaskbar: true`、`resizable: false`
- 尺寸：`petHeight`（默认 260px，与 dsh-pet 默认 462 宽一致）× 16/9 为视频区宽度，窗口高 = 视频高 + 140px 气泡区 + 20px 底边距，宽 = 视频宽 + 40px 边距
- 鼠标穿透：默认 `setIgnoreMouseEvents(true, { forward: true })`，渲染层 `hit.ts` 在 `mousemove` 时判断指针是否在宠物包围盒 / 气泡上，通过 IPC `pet:set-ignore` 切换。这样透明区域不会挡住后面的窗口
- 位置：记忆到 `config.json`，首次按 `corner: top-right, marginX: 24, marginY: 100` 放置；启动时校验位置在当前某块屏幕的 workArea 内，不在就回默认角落
- 托盘：图标 + 菜单（显示 / 隐藏、退出）
- 系统通知：`Notification` 带 `threadId`，点击 → `shell.openExternal(deepLink)`
- 开机自启：`app.setLoginItemSettings`，菜单里开关，写 `config.json`
- 单实例锁：重复启动时把已有窗口叫到前台

### 6.2 状态机（src/state.ts）

```
idle ──(随机计时 20–60s)──▶ random ──(播完)──▶ idle
idle|random ──(pointerdown 在宠物上)──▶ drag
drag ──(pointerup，|v| < 400px/s)──▶ idle
drag ──(pointerup，|v| ≥ 400px/s)──▶ fly
fly ──(落地且 |v| < 50px/s)──▶ idle
任意非 sleep 态 ──(click，位移 < 6px)──▶ react ──(播完)──▶ 回到之前的状态（work 态点击只给 Q 弹 + 音效，不进 react）
idle|random ──(thread:updated)──▶ react(events.done) + 气泡 ──(播完)──▶ idle（drag / fly / react 态收到时只冒泡 + 通知，不打断）
idle|random ──(work 事件 ≠ idle)──▶ work ──(片播完)──▶ work（同档位续播）──(work 事件 = idle)──▶ idle
任意态 ──(右键"睡觉" 或 Alma 睡着)──▶ sleep.start ──▶ sleep.loop
sleep ──(click 或右键"起来" 或 Alma 醒了)──▶ sleep.end ──▶ idle（Alma 还在忙则进 work）
```

- `idle` / `random` 的选片权重由当前 mood 决定（§6.5）
- `fly` 期间撞边 → 播一段 `impacts`，再继续飞（撞击不切走飞行态）
- `sleep` 期间：不随机、不冒泡（系统通知照发）、不响应情绪变化、不响应 `thread:updated` 和 `work`
- 状态机对 `sleep` / `wake` 事件幂等：已在该状态就忽略，避免用户操作和 watcher 轮询互相打架
- `work`（v1.1 加）：`working ∈ {thinking, working, waiting}` 时待机片换成 `events.workStatus` 对应档位的那片，播完续播；不随机小动作。拖拽 / 飞行 / 回应中的不立刻打断，松手 / 落地 / 播完后再进 work

### 6.3 动画播放（src/clips.ts）

- 两个 `<video>` 元素交替：当前片播到剩 0.2s 时预热下一片，`ended` 时切换显示，做到无缝
- 选片：`pick(pool: WeightedClip[], mood, rng)` — 按 `weight × moodMultiplier` 加权随机；同一片不连续选两次（池中只有一片时除外）
- 缺素材：`pick` 时跳过不存在的文件并在控制台 warn 一次
- 素材加载（v1.1 改）：不走 `file://` / publicDir。主进程 `pet:read-asset` 读 `assets/webm/<name>.webm` 的字节（只认 manifest 里列出的片名），渲染层 `AssetStore` 做成 blob URL；启动时 21 片全量预载（~8MB，实测 60ms），换片只剩解码时间
- 掉帧诊断：每 5s 读一次前台 video 的 `getVideoPlaybackQuality()`，有掉帧就打 console（主进程转发到终端），方便排查"看着像慢放"
- 挤压拉伸：`physics` 给出 `scaleX / scaleY`，渲染层用 CSS `transform` 应用到视频容器上，不影响窗口尺寸

### 6.3.1 点击即时反馈（src/feedback.ts，v1.1 加）

参考 Clawd 适配项目的做法：**按下的瞬间**就给反馈，不等表情素材解码。

- Q 弹：Web Animations API 动 CSS `scale` 属性（和物理挤压的 `transform` 互不干扰），`1 → (1.12, 0.88) @20% → (0.96, 1.04) @55% → 1`，260ms ease-out；支点 `50% 100%`
- 嘎嘎：dsh-pet 的 `click-duck.wav`（MIT），`HTMLAudioElement` 单例，音量 0.5，100ms 内连点只响一次；菜单"点击音效 ✓"可关（`config.clickSound`）
- 完整表情动画（挥手 / 害羞 / 傲娇）仍是另一条线：pointerup 且位移 < 6px 才进 `react`

### 6.4 物理（src/physics.ts）

纯函数 + 一个 `step(body, dt, bounds, params)` 积分器：

| 参数 | 默认 | 说明 |
|---|---|---|
| gravity | 1400 px/s² | |
| restitution | 0.78 | 撞墙 / 落地速度衰减 |
| groundFriction | 2.5 /s | 落地后水平速度指数衰减 |
| throwPower | 1.0 | 松手速度倍率 |
| throwMinSpeed | 400 px/s | 低于此速度不进入 fly |
| settleSpeed | 50 px/s | 低于此速度视为停稳 |
| squashMax | 0.18 | 撞击时最大形变比例 |

- 拖拽时记录最近 100ms 的指针位移，松手时算平均速度 × throwPower
- 边界 = 当前屏幕 `workArea`，窗口坐标用 `screen.getDisplayMatching` 取
- 撞击形变量 = `min(squashMax, |v| / 4000)`，200ms 内弹性回弹

### 6.5 情绪映射（src/alma/mood.ts）

输入 `alma emotion get` 的 `blended: { mood, valence, energy }`，输出 mood 类别：

| 类别 | 条件 | 对动画池的影响 |
|---|---|---|
| sleepy | energy ≤ 3 | random 池：哈欠 ×4、小憩 ×3；随机间隔 ×1.5 |
| happy | valence ≥ 7 且 energy ≥ 6 | random 池：哼歌 ×3；clicks 池只留"开心跃动" |
| grumpy | valence ≤ 4 | random 池：东张西望 ×2；clicks 池只留"傲娇生气" |
| neutral | 其余 | manifest 默认权重 |

按 **sleepy → happy → grumpy → neutral** 的顺序判定，先命中先得（例：energy 2 且 valence 8 → sleepy）。

类别变化时给状态机发 `mood` 事件；**不打断**正在播放的动作，只影响下一次选片。

### 6.6 轮询与差分（src/alma/watcher.ts）

| 任务 | 周期 | 做什么 |
|---|---|---|
| emotion | 3s | `alma emotion get` → `mood.ts` 分类 → 变了就发 `mood` |
| threads | 10s | `alma threads --all --json` → 与上次快照按 `id` 比 `updatedAt`；**只对上次快照里已有的线程**判断，避免启动时把历史会话全报一遍；有变化 → 发 `thread:updated { id, title }` |
| status | 30s | `alma status` → 在线 ↔ 离线切换时发 `alma:online` / `alma:offline`（离线时 emotion / threads / work 任务跳过，work 清回 idle） |
| work | 3s | v1.1 加。对"最近 30 分钟更新过 + 上一轮正忙"的线程逐个 `GET run-status`，`work.ts` 映射成 `thinking / working / waiting`，多线程取最忙的（working > thinking > waiting）；和上次不同才发 `work { state, threadId, title }` |
| fatigue | 60s | `alma fatigue` → 睡着 ↔ 醒来的切换点发 `sleep` / `wake`（只在切换时发，避免和用户操作打架；首次探测若已是睡着也发一次 `sleep`，让桌宠启动时就能和 Alma 对齐；用户点了睡觉 / 起来后 1.5 个周期内压住矛盾的读数） |

`run-status` 的 `activity` → 档位：`backgroundShells / backgroundTasks / goalRunning` 有一个在跑 = working（优先）；`generating` = thinking；`sending / queuedSteers / pendingResumes` = waiting；busy 但 activity 全空按 thinking（别闪回 idle）。

`thread:updated` 的处理：非 sleep 态 → 切 `react` 播 `events.done` + 气泡「「{title}」有新回复」（work 态也切，播完回 work 或 idle）；sleep 态 → 不动、不冒泡。两种情况都发系统通知（标题 = 会话标题，正文 = "有新回复"），点击跳 `alma://thread/{id}`。

`alma:offline`：气泡"Alma 没在跑"**只提示一次**，直到重新上线才会再提示。

### 6.7 右键菜单

说一句（从 `config.json` 的 `idleLines` 随机挑一句冒泡，不调模型）/ 回到原位 / 睡觉 | 起来 / 打开 Alma / 点击音效 ✓ / 置顶 ✓ / 开机自启 ✓ / 退出。

## 7. 素材清单（assets/manifest.json）

21 段 webm + 1 个音效，全部来自 dsh-pet（`dsh-pet/assets/webm/` 与 `dsh-pet/assets/sound/`），`scripts/fetch-assets.mjs` 用 raw 直链按文件名拉取（URL 编码），已存在则跳过。

| 池 | 片名 |
|---|---|
| idle | 待机呼吸休闲 |
| drag | 被鼠标拖拽悬空反馈 |
| clicks | 点击回应-开心跃动、点击回应-害羞惊讶、点击回应-傲娇生气 |
| impacts | 碰撞回应-眩晕扶额 |
| random | 东张西望、悠闲哼歌、超大伸懒腰、哈欠连天、原地小憩沉眠、写代码 |
| events.done | 工作状态-雀跃庆祝 |
| events.workStatus（按档位） | 0 工作状态-思考冒泡、1 工作状态-忙碌点按、2 工作状态-清点归档、3 工作状态-原地踱步张望、4 工作状态-雀跃庆祝、5 工作状态-垂头叹气冒汗 |
| sleep | 睡觉-开始、睡觉-循环、睡觉-起来 |
| sound.click | click-duck.wav（音量 0.5、100ms 节流） |

manifest 同时承载：物理参数、默认尺寸 / 角落、各池基础权重、mood 对各池的倍率 / 白名单、随机间隔范围、气泡样式常量、音效参数。格式对齐 dsh-pet 的 `animations` 字段命名，方便以后直接兼容 pet pack。

## 8. 配置（Electron `userData/config.json`）

路径：`~/Library/Application Support/alma-dsh-pet/config.json`（**不放** `~/.config/alma/`，Alma 整理配置目录时不受影响）。

字段：`position {x,y}`、`petHeight`、`alwaysOnTop`、`launchAtLogin`、`deepLinks { thread, newThread }`、`idleLines[]`、`lastMood`、`almaBin`、`clickSound`。损坏或缺失 → 全部回默认值并重写文件。

## 9. 错误处理与降级

| 情况 | 行为 |
|---|---|
| `alma` 不在 PATH / 探测失败 | offline 模式，桌宠正常待机，每 30s 重试探测 |
| 单次 CLI 超时 / 报错 | 跳过本轮，不改状态 |
| 单个线程 `run-status` 失败 | 跳过该线程，其它照常 |
| `alma emotion get` 连续 3 次失败 | mood → neutral |
| 素材文件缺失 / 读不出 / 解码失败 | 该片标记不可用并从池中剔除，warn 一次；idle 全挂时退回 random 里任一片 |
| 配置文件损坏 | 回默认并重写 |
| 记忆的位置不在任何屏幕内 | 回默认角落 |
| 重复启动 | 单实例锁，唤起已有窗口 |

## 10. 测试

- `physics.test.ts`：自由落体落地后速度归零、水平摩擦衰减、撞左右边速度反向且衰减、形变量不超 squashMax
- `mood.test.ts`：四个类别的边界值（valence 7 / energy 6、energy 3、valence 4）
- `selection.test.ts`：加权选择分布（固定种子跑 1000 次，比例误差 < 10%）、不连续重复、缺素材剔除
- `parse.test.ts`：emotion JSON、fatigue 的 awake / asleep / 垃圾输出、threads 数组与非数组、status 在线判定、run-status 的忙 / 不忙 / 垃圾输入
- `manifest.test.ts`：每个池里的片都在 `assets/webm/` 有非空文件；mood 规则引用的片名都存在于对应池
- `config.test.ts`：`mergeConfig` 对垃圾输入回默认、对部分输入合并
- `work.test.ts`：run-status → thinking / working / waiting 的优先级、多线程取最忙、候选线程筛选
- `watcher.test.ts`：threads 差分——首次快照不报、已有线程 updatedAt 变化报一次、新线程不报、离线时不请求；work 事件的发 / 不重复发 / 离线清回 idle；fatigue 首次对齐与压制窗口
- 手动 smoke：拖拽甩出屏幕边能弹回、透明区不挡点击、通知点击能跳会话、睡觉 / 起来双向同步、Alma 退出后桌宠仍在且只提示一次

## 11. 开发与运行

- `npm run fetch-assets` → 拉素材
- `npm run dev` → Vite + Electron 热重载
- `npm test` → vitest
- `npm run build` → `electron-builder` 打 `alma-dsh-pet-{version}-arm64.dmg` 到 `dist/`
- 首次安装 Electron 若慢，`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 写进 `.npmrc`

## 12. 后续（不在 v1）

- v2：桌宠上直接聊（`alma thread send` + `alma thread wait`）、TTS、待办、开机画面
- 第三层素材链：Alma 形象的提示词配方 → 绿幕视频 → 透明 webm，做成 pet pack 直接换皮
- 若 Alma 提供 hook / 事件推送，用 push 替换 watcher 的轮询（接口已隔离）
