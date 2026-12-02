// 主进程 / preload / 渲染层共用的契约类型。
// 这个文件不能 import 任何 DOM 或 Electron 的东西：它同时被 tsc（CommonJS）和 Vite（ESM）编译。

/** Alma 情绪映射出来的四类 + 未知（CLI 连续失败 / 还没拿到数据） */
export type Mood = 'sleepy' | 'happy' | 'grumpy' | 'neutral' | 'unknown'

export const MOODS: readonly Mood[] = ['sleepy', 'happy', 'grumpy', 'neutral', 'unknown']

/** `alma emotion get` 里 blended 的那一段 */
export interface EmotionSnapshot {
  mood: string
  valence: number
  energy: number
}

/** `alma threads --all --json` 里我们关心的字段 */
export interface ThreadInfo {
  id: string
  title: string
  updatedAt: string
}

/** 动画池里的一项：片名（= webm 文件名，不带扩展名）+ 基础权重 */
export interface WeightedClip {
  name: string
  weight: number
}

export type ClipPoolName = 'idle' | 'drag' | 'clicks' | 'impacts' | 'random'

export interface PhysicsParams {
  gravity: number
  restitution: number
  groundFriction: number
  throwPower: number
  throwMinSpeed: number
  settleSpeed: number
  squashMax: number
}

export interface PoolRule {
  /** 片名 → 权重倍率（乘在 manifest 基础权重上） */
  multipliers?: Record<string, number>
  /** 只保留这些片 */
  only?: string[]
}

export interface MoodRule {
  pools?: Partial<Record<ClipPoolName, PoolRule>>
  /** 随机动作间隔倍率（>1 = 更懒） */
  randomIntervalScale?: number
}

export type MoodRules = Partial<Record<Mood, MoodRule>>

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

export interface Manifest {
  version: number
  source: {
    repo: string
    ref: string
    dir: string
    license: string
    trayIcon: string
    clickSound?: string
  }
  defaults: {
    petHeight: number
    corner: Corner
    marginX: number
    marginY: number
  }
  window: {
    /** 头顶气泡区高度 */
    bubbleAreaHeight: number
    /** 视频下方留白 */
    bottomMargin: number
    /** 视频左右各留白 */
    marginX: number
  }
  physics: PhysicsParams
  random: {
    intervalMinMs: number
    intervalMaxMs: number
  }
  bubble: {
    durationMs: number
    maxVisible: number
  }
  sound: {
    /** 点击音效文件名（assets/sound/ 下） */
    click: string
    clickVolume: number
    clickThrottleMs: number
  }
  animations: {
    idle: WeightedClip[]
    drag: WeightedClip[]
    clicks: WeightedClip[]
    impacts: WeightedClip[]
    random: WeightedClip[]
    events: {
      done: WeightedClip[]
      /** 按工作状态档位排列，索引对齐 WorkStateIdx：0 thinking 1 working 2 result 3 waiting 4 success 5 error */
      workStatus: WeightedClip[]
    }
    sleep: { start: WeightedClip[]; loop: WeightedClip[]; end: WeightedClip[] }
  }
  mood: MoodRules
}

/** 持久化到 userData/config.json 的全部字段 */
export interface PetConfig {
  /** 窗口左上角（屏幕坐标，dip）；null = 用默认角落 */
  position: { x: number; y: number } | null
  petHeight: number
  alwaysOnTop: boolean
  launchAtLogin: boolean
  deepLinks: {
    thread: string
    newThread: string
  }
  idleLines: string[]
  lastMood: Mood
  /** 显式指定 alma 二进制；null = 按默认顺序探测 */
  almaBin: string | null
  /** 点宠物时播不播嘎嘎声 */
  clickSound: boolean
}

/** Alma 在干什么：idle = 没任务；其余三档对应 dsh-pet 的工作状态动画 */
export type WorkState = 'idle' | 'thinking' | 'working' | 'waiting'

/** `GET /api/threads/:id/run-status` 的内容 */
export interface RunStatus {
  id: string
  title: string
  busy: boolean
  /** done | error | stopped | running | ... */
  state: string
  reasons: string[]
  activity: {
    generating: boolean
    sending: number
    queuedSteers: number
    pendingResumes: number
    backgroundShells: number
    backgroundTasks: number
    goalRunning: boolean
  }
}

/** watcher（主进程）→ 渲染层的事件 */
export type AlmaEvent =
  | { type: 'mood'; mood: Mood }
  | { type: 'thread:updated'; id: string; title: string }
  | { type: 'alma:online' }
  | { type: 'alma:offline' }
  | { type: 'sleep' }
  | { type: 'wake' }
  /** 工作状态变了（含回到 idle）；threadId / title 是当前最忙的那个线程 */
  | { type: 'work'; state: WorkState; threadId: string | null; title: string | null }

/** 所有 alma CLI 调用的抽象：成功 resolve stdout，失败 / 超时 / 非零退出 reject。 */
export interface AlmaBridge {
  emotion(): Promise<string>
  threads(): Promise<string>
  fatigue(): Promise<string>
  status(): Promise<string>
  sleep(): Promise<string>
  wake(): Promise<string>
  /** 某个线程的 run-status JSON（走本地 HTTP，CLI 没有非阻塞等价命令） */
  runStatus(threadId: string): Promise<string>
}

/** 屏幕坐标下的矩形（dip） */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** 原生右键菜单点了之后主进程通知渲染层做的事 */
export type MenuAction =
  | { action: 'say' }
  | { action: 'sleep-toggle' }
  | { action: 'reset-position' }
  | { action: 'set-click-sound'; enabled: boolean }

/** preload 通过 contextBridge 暴露给渲染层的 window.pet */
export interface PetApi {
  getConfig(): Promise<PetConfig>
  /** 主进程从 assets/manifest.json 读出来的清单（渲染层不直接 import，避免和 publicDir 打架） */
  getManifest(): Promise<Manifest>
  getBounds(): Promise<Rect>
  /** 窗口所在屏幕的 workArea（去掉菜单栏 / Dock） */
  getDisplayArea(): Promise<Rect>
  setPosition(pos: { x: number; y: number }): void
  persistPosition(): void
  setIgnoreMouse(ignore: boolean): void
  openThread(id: string): void
  openAlma(): void
  contextMenu(opts: { sleeping: boolean }): void
  almaSleep(): void
  almaWake(): void
  /** 读 assets/webm/<name>.webm 或 assets/sound/<name>，渲染层拿去做 blob URL */
  readAsset(kind: 'webm' | 'sound', name: string): Promise<ArrayBuffer>
  onEvent(cb: (e: AlmaEvent) => void): () => void
  onMenu(cb: (m: MenuAction) => void): () => void
}
