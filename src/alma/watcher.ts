// Watcher：按周期轮询 alma CLI，把变化整理成 AlmaEvent 发出去。跑在主进程，bridge 由外部注入。
import type { AlmaBridge, AlmaEvent, Mood, RunStatus, ThreadInfo, WorkState } from '../../shared/types'
import { diffThreads } from './diff'
import { classifyMood } from './mood'
import { parseEmotion, parseFatigue, parseRunStatus, parseStatus, parseThreads } from './parse'
import { aggregateWork, candidatesFor } from './work'

export class AlmaOfflineError extends Error {
  constructor(cmd: string) {
    super(`alma 离线，跳过 ${cmd}`)
    this.name = 'AlmaOfflineError'
  }
}

/** 什么都不做的 bridge：所有调用直接 reject。找不到 alma 二进制时用它。 */
export const OFFLINE_BRIDGE: AlmaBridge = {
  emotion: () => Promise.reject(new AlmaOfflineError('emotion get')),
  threads: () => Promise.reject(new AlmaOfflineError('threads')),
  fatigue: () => Promise.reject(new AlmaOfflineError('fatigue')),
  status: () => Promise.reject(new AlmaOfflineError('status')),
  sleep: () => Promise.reject(new AlmaOfflineError('sleep')),
  wake: () => Promise.reject(new AlmaOfflineError('wake')),
  runStatus: () => Promise.reject(new AlmaOfflineError('run-status')),
}

export type WatcherTask = 'status' | 'emotion' | 'threads' | 'work' | 'fatigue'

export const DEFAULT_INTERVALS: Record<WatcherTask, number> = {
  status: 30_000,
  emotion: 3_000,
  threads: 10_000,
  work: 3_000,
  fatigue: 60_000,
}

/** 这么久内更新过的线程才去查 run-status（加上一轮正忙的） */
export const WORK_RECENT_MS = 30 * 60_000

/** emotion 连续失败这么多次就放弃当前 mood */
export const EMOTION_FAIL_LIMIT = 3

export interface WatcherOptions {
  onEvent: (e: AlmaEvent) => void
  intervals?: Partial<Record<WatcherTask, number>>
  log?: (msg: string) => void
}

type Timer = ReturnType<typeof setTimeout>

export class Watcher {
  private readonly bridge: AlmaBridge
  private readonly onEvent: (e: AlmaEvent) => void
  private readonly log: (msg: string) => void
  private readonly intervals: Record<WatcherTask, number>
  private readonly timers = new Map<WatcherTask, Timer>()
  private running = false

  private online: boolean | null = null
  private asleep: boolean | null = null
  private mood: Mood = 'unknown'
  private emotionFails = 0
  private threads: ThreadInfo[] | null = null
  private fatigueHold: { asleep: boolean; until: number } | null = null
  private work: { state: WorkState; threadId: string | null; title: string | null } = { state: 'idle', threadId: null, title: null }
  private busyIds: ReadonlySet<string> = new Set()

  constructor(bridge: AlmaBridge, opts: WatcherOptions) {
    this.bridge = bridge
    this.onEvent = opts.onEvent
    this.log = opts.log ?? (() => {})
    this.intervals = { ...DEFAULT_INTERVALS, ...opts.intervals }
  }

  get isOnline(): boolean {
    return this.online === true
  }

  get currentMood(): Mood {
    return this.mood
  }

  get currentWork(): { state: WorkState; threadId: string | null; title: string | null } {
    return this.work
  }

  start(): void {
    if (this.running) return
    this.running = true
    for (const task of Object.keys(this.intervals) as WatcherTask[]) this.schedule(task, 0)
  }

  stop(): void {
    this.running = false
    for (const id of this.timers.values()) clearTimeout(id)
    this.timers.clear()
  }

  private schedule(task: WatcherTask, delay: number): void {
    if (!this.running) return
    const id = setTimeout(() => void this.run(task), delay)
    this.timers.set(task, id)
  }

  private async run(task: WatcherTask): Promise<void> {
    if (!this.running) return
    try {
      await this.taskFns[task]()
    } catch (err) {
      this.log(`${task} 轮询出错：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      this.schedule(task, this.intervals[task])
    }
  }

  private emit(e: AlmaEvent): void {
    const detail =
      e.type === 'mood'
        ? ` ${e.mood}`
        : e.type === 'thread:updated'
          ? ` ${e.title}`
          : e.type === 'work'
            ? ` ${e.state}${e.title ? ` (${e.title})` : ''}`
            : ''
    this.log(`事件 ${e.type}${detail}`)
    this.onEvent(e)
  }

  private setWork(next: { state: WorkState; threadId: string | null; title: string | null }): void {
    if (next.state === this.work.state && next.threadId === this.work.threadId) return
    this.work = next
    this.emit({ type: 'work', ...next })
  }

  private readonly taskFns: Record<WatcherTask, () => Promise<void>> = {
    status: async () => {
      let online = false
      try {
        online = parseStatus(await this.bridge.status())
      } catch {
        online = false
      }
      if (online !== this.online) {
        this.online = online
        this.emit({ type: online ? 'alma:online' : 'alma:offline' })
        // 掉线了就别让桌宠一直保持着"忙碌"姿势
        if (!online) {
          this.busyIds = new Set()
          this.setWork({ state: 'idle', threadId: null, title: null })
        }
      }
    },

    emotion: async () => {
      if (!this.isOnline) return
      try {
        const snap = parseEmotion(await this.bridge.emotion())
        if (!snap) throw new Error('解析失败')
        this.emotionFails = 0
        const mood = classifyMood(snap)
        if (mood !== this.mood) {
          this.mood = mood
          this.emit({ type: 'mood', mood })
        }
      } catch (err) {
        this.emotionFails++
        if (this.emotionFails >= EMOTION_FAIL_LIMIT && this.mood !== 'unknown') {
          this.mood = 'unknown'
          this.emit({ type: 'mood', mood: 'unknown' })
        }
        throw err
      }
    },

    threads: async () => {
      if (!this.isOnline) return
      const list = parseThreads(await this.bridge.threads())
      if (!list) throw new Error('解析失败，保留上次快照')
      const changed = diffThreads(this.threads, list)
      this.threads = list
      for (const t of changed) this.emit({ type: 'thread:updated', id: t.id, title: t.title })
    },

    // 哪个线程在干活：只查"最近更新过 + 上一轮正忙"的线程，每 3s 一轮
    work: async () => {
      if (!this.isOnline || !this.threads) return
      const ids = candidatesFor(this.threads, this.busyIds, Date.now(), WORK_RECENT_MS)
      const list: RunStatus[] = []
      await Promise.all(
        ids.map(async (id) => {
          try {
            const rs = parseRunStatus(await this.bridge.runStatus(id))
            if (rs) list.push(rs)
          } catch {
            /* 单个线程查不到不影响其它 */
          }
        }),
      )
      this.busyIds = new Set(list.filter((r) => r.busy).map((r) => r.id))
      this.setWork(aggregateWork(list))
    },

    fatigue: async () => {
      const asleep = parseFatigue(await this.bridge.fatigue())
      // 刚被用户点了睡觉 / 起来：CLI 可能还没来得及落盘，这段时间读数和用户操作矛盾就先信用户
      if (this.fatigueHold && Date.now() < this.fatigueHold.until) {
        if (asleep !== this.fatigueHold.asleep) {
          this.log('fatigue 读数与刚做的操作不一致，先按用户操作')
          return
        }
        this.fatigueHold = null
      }
      if (this.asleep === null) {
        // 首次探测：已经是睡着的就对齐一次，醒着的不用发
        this.asleep = asleep
        if (asleep) this.emit({ type: 'sleep' })
      } else if (asleep !== this.asleep) {
        this.asleep = asleep
        this.emit({ type: asleep ? 'sleep' : 'wake' })
      }
    },
  }

  /** 用户在桌宠上点了睡觉：让 Alma 跟着睡，并把本地状态先对齐，避免轮询来回打架 */
  async requestSleep(): Promise<void> {
    this.asleep = true
    this.fatigueHold = { asleep: true, until: Date.now() + this.intervals.fatigue * 1.5 }
    try {
      await this.bridge.sleep()
    } catch (err) {
      this.log(`alma sleep 失败（桌宠照睡）：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /** 用户在桌宠上点了起来：让 Alma 跟着醒 */
  async requestWake(): Promise<void> {
    this.asleep = false
    this.fatigueHold = { asleep: false, until: Date.now() + this.intervals.fatigue * 1.5 }
    try {
      await this.bridge.wake()
    } catch (err) {
      this.log(`alma wake 失败（桌宠照醒）：${err instanceof Error ? err.message : String(err)}`)
    }
  }
}
