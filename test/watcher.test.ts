import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AlmaBridge, AlmaEvent } from '../shared/types'
import { OFFLINE_BRIDGE, Watcher } from '../src/alma/watcher'

const RUNNING = '✅ Alma is running at http://localhost:23001'
const AWAKE = 'Fatigue: 8/100 (awake (forced))'
const ASLEEP = 'Fatigue: 95/100 (asleep)'
const EMO = JSON.stringify({ blended: { mood: 'cheerful', valence: 8, energy: 8 } })

interface Script {
  status?: string[]
  emotion?: string[]
  threads?: string[]
  fatigue?: string[]
}

/** 按脚本顺序返回输出；脚本用完就一直重复最后一项。记录每个方法被调了几次。 */
function scriptedBridge(script: Script) {
  const calls = { status: 0, emotion: 0, threads: 0, fatigue: 0, sleep: 0, wake: 0 }
  const next = (q: string[] | undefined, fallback: string) => {
    if (!q || q.length === 0) return fallback
    const v = q.length > 1 ? q.shift()! : q[0]
    return v
  }
  const bridge: AlmaBridge = {
    status: () => (calls.status++, Promise.resolve(next(script.status, RUNNING))),
    emotion: () => (calls.emotion++, Promise.resolve(next(script.emotion, EMO))),
    threads: () => (calls.threads++, Promise.resolve(next(script.threads, '[]'))),
    fatigue: () => (calls.fatigue++, Promise.resolve(next(script.fatigue, AWAKE))),
    sleep: () => (calls.sleep++, Promise.resolve('ok')),
    wake: () => (calls.wake++, Promise.resolve('ok')),
  }
  return { bridge, calls }
}

const threadsJson = (list: { id: string; title: string; updatedAt: string }[]) => JSON.stringify(list)

/** 只看睡眠相关事件（忽略 online / mood） */
const sleepEv = (evs: AlmaEvent[]) => evs.filter((e) => e.type === 'sleep' || e.type === 'wake')
/** 只看在线状态事件 */
const connEv = (evs: AlmaEvent[]) => evs.filter((e) => e.type === 'alma:online' || e.type === 'alma:offline')

describe('Watcher', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  async function flush(ms = 1) {
    await vi.advanceTimersByTimeAsync(ms)
  }

  it('首次快照不报；已有线程 updatedAt 变化报一次；新线程不报', async () => {
    const { bridge, calls } = scriptedBridge({
      threads: [
        threadsJson([{ id: 'a', title: 'A', updatedAt: '1' }]),
        threadsJson([
          { id: 'a', title: 'A', updatedAt: '2' },
          { id: 'new', title: 'New', updatedAt: '9' },
        ]),
        threadsJson([
          { id: 'a', title: 'A', updatedAt: '2' },
          { id: 'new', title: 'New', updatedAt: '9' },
        ]),
      ],
    })
    const events: AlmaEvent[] = []
    const w = new Watcher(bridge, { onEvent: (e) => events.push(e) })
    w.start()
    await flush()

    expect(calls.threads).toBe(1)
    expect(events.filter((e) => e.type === 'thread:updated')).toEqual([])

    await vi.advanceTimersByTimeAsync(10_000)
    expect(events.filter((e) => e.type === 'thread:updated')).toEqual([{ type: 'thread:updated', id: 'a', title: 'A' }])

    await vi.advanceTimersByTimeAsync(10_000)
    expect(events.filter((e) => e.type === 'thread:updated')).toHaveLength(1)
    w.stop()
  })

  it('离线时 emotion / threads 不请求，offline 只发一次；重新上线发 online', async () => {
    const { bridge, calls } = scriptedBridge({ status: ['❌ not running', '❌ not running', '❌ not running', RUNNING] })
    const events: AlmaEvent[] = []
    const w = new Watcher(bridge, { onEvent: (e) => events.push(e) })
    w.start()
    await flush()
    expect(events).toEqual([{ type: 'alma:offline' }])

    await vi.advanceTimersByTimeAsync(35_000) // 跨过若干个 emotion(3s) / threads(10s) 周期和一次 status(30s)
    expect(calls.emotion).toBe(0)
    expect(calls.threads).toBe(0)
    expect(events.filter((e) => e.type === 'alma:offline')).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(60_000) // 再过两次 status 轮询，第三次拿到 RUNNING
    expect(connEv(events)).toEqual([{ type: 'alma:offline' }, { type: 'alma:online' }])
    expect(w.isOnline).toBe(true)
    expect(calls.emotion).toBeGreaterThan(0)
    w.stop()
  })

  it('emotion：分类变化才发 mood；连续 3 次解析失败 → unknown；恢复后重新分类', async () => {
    const { bridge } = scriptedBridge({
      emotion: [EMO, EMO, 'garbage', 'garbage', 'garbage', 'garbage', JSON.stringify({ blended: { valence: 2, energy: 5 } })],
    })
    const events: AlmaEvent[] = []
    const w = new Watcher(bridge, { onEvent: (e) => events.push(e) })
    w.start()
    await flush()
    expect(events.filter((e) => e.type === 'mood')).toEqual([{ type: 'mood', mood: 'happy' }])

    await vi.advanceTimersByTimeAsync(3_000) // 第二次 happy，不发
    expect(events.filter((e) => e.type === 'mood')).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(9_000) // 三次失败
    expect(events.filter((e) => e.type === 'mood')).toEqual([{ type: 'mood', mood: 'happy' }, { type: 'mood', mood: 'unknown' }])

    await vi.advanceTimersByTimeAsync(3_000) // 第四次失败，unknown 不重复发
    expect(events.filter((e) => e.type === 'mood')).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(3_000) // 恢复 → grumpy
    expect(events.filter((e) => e.type === 'mood').at(-1)).toEqual({ type: 'mood', mood: 'grumpy' })
    expect(w.currentMood).toBe('grumpy')
    w.stop()
  })

  it('fatigue：首次已睡着发一次 sleep；之后只在切换点发', async () => {
    const { bridge } = scriptedBridge({ fatigue: [ASLEEP, ASLEEP, AWAKE, AWAKE, ASLEEP] })
    const events: AlmaEvent[] = []
    const w = new Watcher(bridge, { onEvent: (e) => events.push(e) })
    w.start()
    await flush()
    expect(sleepEv(events)).toEqual([{ type: 'sleep' }])

    await vi.advanceTimersByTimeAsync(60_000)
    expect(sleepEv(events)).toEqual([{ type: 'sleep' }])

    await vi.advanceTimersByTimeAsync(60_000)
    expect(sleepEv(events)).toEqual([{ type: 'sleep' }, { type: 'wake' }])

    await vi.advanceTimersByTimeAsync(120_000)
    expect(sleepEv(events).map((e) => e.type)).toEqual(['sleep', 'wake', 'sleep'])
    w.stop()
  })

  it('首次探测是醒着的不发任何东西', async () => {
    const { bridge } = scriptedBridge({ fatigue: [AWAKE] })
    const events: AlmaEvent[] = []
    const w = new Watcher(bridge, { onEvent: (e) => events.push(e) })
    w.start()
    await flush()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(events.some((e) => e.type === 'sleep' || e.type === 'wake')).toBe(false)
    w.stop()
  })

  it('OFFLINE_BRIDGE：只发一次 offline，其余任务静默跳过', async () => {
    const events: AlmaEvent[] = []
    const logs: string[] = []
    const w = new Watcher(OFFLINE_BRIDGE, { onEvent: (e) => events.push(e), log: (m) => logs.push(m) })
    w.start()
    await flush()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(events).toEqual([{ type: 'alma:offline' }])
    expect(w.isOnline).toBe(false)
    // fatigue 读不到会记日志，但不该发 sleep / wake
    expect(events.some((e) => e.type === 'sleep' || e.type === 'wake')).toBe(false)
    expect(logs.some((l) => l.includes('fatigue'))).toBe(true)
    w.stop()
  })

  it('requestSleep / requestWake 调 bridge，并在短时间内压住矛盾的轮询读数', async () => {
    const { bridge, calls } = scriptedBridge({ fatigue: [AWAKE] }) // Alma 那边其实一直是醒的
    const events: AlmaEvent[] = []
    const w = new Watcher(bridge, { onEvent: (e) => events.push(e) })
    w.start()
    await flush()
    await w.requestSleep()
    expect(calls.sleep).toBe(1)

    await vi.advanceTimersByTimeAsync(60_000) // 读到 awake，但和刚做的操作矛盾 → 忽略
    expect(sleepEv(events)).toEqual([])

    await vi.advanceTimersByTimeAsync(60_000) // 压制窗口（1.5 个周期）过了 → 自愈成 wake
    expect(sleepEv(events)).toEqual([{ type: 'wake' }])

    await w.requestWake()
    expect(calls.wake).toBe(1)
    await vi.advanceTimersByTimeAsync(60_000) // 读到 awake，和操作一致 → 解除压制，无事件
    expect(sleepEv(events)).toEqual([{ type: 'wake' }])
    w.stop()
  })

  it('requestSleep 之后 Alma 真睡了：读数一致，不发任何事件', async () => {
    const { bridge } = scriptedBridge({ fatigue: [AWAKE, ASLEEP] })
    const events: AlmaEvent[] = []
    const w = new Watcher(bridge, { onEvent: (e) => events.push(e) })
    w.start()
    await flush()
    await w.requestSleep()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sleepEv(events)).toEqual([])
    w.stop()
  })
})
