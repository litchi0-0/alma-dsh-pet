# alma-dsh-pet

住在 macOS 桌面上的 Alma 桌宠：透明置顶小窗，素材是 dsh-pet 的"鲸鱼女仆"，接上本机的 `alma` CLI 做情绪联动、会话冒泡、睡觉同步。

设计文档：[docs/superpowers/specs/2026-12-02-alma-dsh-pet-design.md](docs/superpowers/specs/2026-12-02-alma-dsh-pet-design.md)

## 能做什么

- 待机会呼吸，每 20–60s 随机做一个小动作（东张西望 / 哼歌 / 伸懒腰 / 打哈欠 / 写代码……）
- 拖拽、甩出去会飞、撞边反弹、落地挤压拉伸
- 点一下有回应；右键菜单：说一句 / 回到原位 / 睡觉·起来 / 打开 Alma / 置顶 / 开机自启 / 退出
- Alma 情绪变化 3s 内反映到动作倾向（困了多打哈欠、开心多哼歌、不高兴只傲娇）
- 任意 Alma 会话有新回复：桌宠庆祝 + 头顶冒泡 + macOS 通知，点气泡或通知跳到那个会话
- 右键"睡觉"会让 Alma `alma sleep`；Alma 自己睡 / 醒，桌宠也跟着
- Alma 没在跑时桌宠照常待机，只提示一次，之后每 30s 重试探测

## 跑起来

```bash
npm install                 # Electron 二进制慢的话：ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
npm run fetch-assets        # 拉 dsh-pet 的 16 段 webm 到 assets/webm/（仓库里已带，一般不用跑）
npm run dev                 # 编译主进程 → 起 Vite → 起 Electron（渲染层热重载；改主进程要重跑）
npm test                    # vitest，纯逻辑模块
npm run typecheck           # 渲染层 + 主进程两套 tsconfig
npm run build               # typecheck → test → vite build → tsc → electron-builder 打 arm64 dmg 到 release/
npm run build:dir           # 只打 release/mac-arm64/alma-dsh-pet.app，不打 dmg
```

打包时 electron-builder 要下 Electron zip，国内网络建议带上镜像：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm run build
```

调试渲染层：DevTools 没有自动打开，开发模式下按 `Cmd+R` 刷新渲染层；想看 console 就看终端——渲染层的 `console.log` 会转发到主进程 stdout。

## 配置

`~/Library/Application Support/alma-dsh-pet/config.json`（不放 `~/.config/alma/`，不会和 Alma 自己的配置混在一起）：

```json
{
  "position": { "x": 914, "y": 125 },
  "petHeight": 260,
  "alwaysOnTop": true,
  "launchAtLogin": false,
  "deepLinks": { "thread": "alma://thread/{id}", "newThread": "alma://thread/new" },
  "idleLines": ["在呢在呢~", "……"],
  "lastMood": "neutral",
  "almaBin": null
}
```

- `almaBin`：显式指定 `alma` 二进制。留 `null` 时按 配置 → 环境变量 `ALMA_BIN` → `~/.local/bin/alma` → `/usr/local/bin/alma` → `/opt/homebrew/bin/alma` → `zsh -lc 'command -v alma'` 找
- 文件损坏 / 缺失 → 全部回默认并重写
- 记忆的位置跑到屏幕外 → 回默认角落

## 和 Alma 的耦合面

只有 `electron/almaBridge.ts`（调 CLI）和 `src/alma/parse.ts`（解析输出）两处。桌宠**不写 Alma 的任何文件**。

| 用途 | 命令 | 周期 |
|---|---|---|
| 情绪 | `alma emotion get` | 3s |
| 会话快照 | `alma threads --all --json` | 10s |
| 在线检测 | `alma status` | 30s |
| 睡眠状态 | `alma fatigue` | 60s |
| 入睡 / 唤醒 | `alma sleep` / `alma wake` | 用户点的时候 |

## 素材

`assets/webm/` 里 16 段 VP9-alpha 透明 webm 全部来自 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)（MIT），`assets/manifest.json` 记录了来源 commit、各池权重、mood 规则和物理参数。许可证原文在 `assets/webm/LICENSE-dsh-pet.txt`。`assets/tray.png` 是 dsh-pet 的 logo（托盘图标），`assets/icon.png` 是它放大到 1024 的版本（electron-builder 打 mac 包要求 ≥512），想换应用图标直接替换 `assets/icon.png`。

## 目录

```
electron/     主进程：窗口 / 托盘 / 菜单 / 通知 / 配置 / CLI bridge
shared/       两端共用的契约类型、默认配置、manifest 校验
src/          渲染层：状态机 / 双 video 播放 / 物理 / 气泡 / 命中
src/alma/     纯逻辑：mood 映射、CLI 输出解析、会话差分、轮询 Watcher
test/         vitest
scripts/      fetch-assets.mjs、dev.mjs
```
