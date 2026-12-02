import { describe, expect, it } from 'vitest'
import type { RunStatus, ThreadInfo } from '../shared/types'
import { aggregateWork, candidatesFor, workStateOf, WORK_INDEX } from '../src/alma/work'

function rs(id: string, activity: Partial<RunStatus['activity']> = {}, busy = true): RunStatus {
  return {
    id,
    title: `T-${id}`,
    busy,
    state: busy ? 'running' : 'done',
    reasons: [],
    activity: {
      generating: false,
      sending: 0,
      queuedSteers: 0,
      pendingResumes: 0,
      backgroundShells: 0,
      backgroundTasks: 0,
      goalRunning: false,
      ...activity,
    },
  }
}

describe('workStateOf', () => {
  it('不忙 → null', () => {
    expect(workStateOf(rs('a', { generating: true }, false))).toBeNull()
  })
  it('工具 / 后台任务 / goal 在跑 = working（优先于 generating）', () => {
    expect(workStateOf(rs('a', { backgroundShells: 1 }))).toBe('working')
    expect(workStateOf(rs('a', { backgroundTasks: 2, generating: true }))).toBe('working')
    expect(workStateOf(rs('a', { goalRunning: true }))).toBe('working')
  })
  it('模型在生成 = thinking；等输入 = waiting', () => {
    expect(workStateOf(rs('a', { generating: true }))).toBe('thinking')
    expect(workStateOf(rs('a', { sending: 1 }))).toBe('waiting')
    expect(workStateOf(rs('a', { queuedSteers: 1, pendingResumes: 1 }))).toBe('waiting')
    expect(workStateOf(rs('a', { generating: true, sending: 1 }))).toBe('thinking')
  })
  it('忙但 activity 全空 → thinking（别闪回 idle）', () => {
    expect(workStateOf(rs('a'))).toBe('thinking')
  })
})

describe('aggregateWork', () => {
  it('都不忙 → idle', () => {
    expect(aggregateWork([rs('a', {}, false), rs('b', {}, false)])).toEqual({ state: 'idle', threadId: null, title: null })
    expect(aggregateWork([])).toEqual({ state: 'idle', threadId: null, title: null })
  })
  it('挑最忙的：working > thinking > waiting', () => {
    expect(aggregateWork([rs('w', { sending: 1 }), rs('t', { generating: true }), rs('k', { backgroundTasks: 1 })])).toEqual({
      state: 'working',
      threadId: 'k',
      title: 'T-k',
    })
    expect(aggregateWork([rs('w', { sending: 1 }), rs('t', { generating: true })])).toEqual({ state: 'thinking', threadId: 't', title: 'T-t' })
    expect(aggregateWork([rs('w', { sending: 1 })])).toEqual({ state: 'waiting', threadId: 'w', title: 'T-w' })
  })
  it('空标题 → null', () => {
    const r = rs('x', { generating: true })
    r.title = ''
    expect(aggregateWork([r]).title).toBeNull()
  })
})

describe('candidatesFor', () => {
  const NOW = Date.parse('2026-12-02T08:00:00Z')
  const threads: ThreadInfo[] = [
    { id: 'fresh', title: '', updatedAt: '2026-12-02T07:45:00Z' }, // 15 分钟前 → 查
    { id: 'stale', title: '', updatedAt: '2026-12-02T06:00:00Z' }, // 2 小时前 → 不查
    { id: 'bad', title: '', updatedAt: 'garbage' }, // 解析不了 → 不查
    { id: 'busy', title: '', updatedAt: '2026-12-01T00:00:00Z' }, // 很久没更新但上一轮正忙 → 查
  ]

  it('最近更新过 + 上一轮正忙的', () => {
    const ids = candidatesFor(threads, new Set(['busy']), NOW, 30 * 60_000)
    expect(ids.sort()).toEqual(['busy', 'fresh'])
  })
  it('没有正忙的就只看最近更新', () => {
    expect(candidatesFor(threads, new Set(), NOW, 30 * 60_000)).toEqual(['fresh'])
  })
})

describe('WORK_INDEX', () => {
  it('对齐 dsh-pet 的 workStatus 档位', () => {
    expect(WORK_INDEX).toEqual({ thinking: 0, working: 1, result: 2, waiting: 3, success: 4, error: 5 })
  })
})
