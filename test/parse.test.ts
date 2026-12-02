import { describe, expect, it } from 'vitest'
import { parseEmotion, parseFatigue, parseRunStatus, parseStatus, parseThreads } from '../src/alma/parse'

const EMOTION = JSON.stringify({
  base: { mood: 'cheerful', energy: 7, valence: 7 },
  context: null,
  blended: { mood: 'cheerful', valence: 5, energy: 5 },
})

describe('parseEmotion', () => {
  it('解析真实输出，取 blended', () => {
    expect(parseEmotion(EMOTION)).toEqual({ mood: 'cheerful', valence: 5, energy: 5 })
  })
  it('blended 缺失时退回 base', () => {
    expect(parseEmotion(JSON.stringify({ base: { mood: 'sad', energy: 2, valence: 3 } }))).toEqual({
      mood: 'sad',
      valence: 3,
      energy: 2,
    })
  })
  it('垃圾输出 → null', () => {
    expect(parseEmotion('')).toBeNull()
    expect(parseEmotion('Error: not running')).toBeNull()
    expect(parseEmotion('{"blended":{"mood":"x"}}')).toBeNull()
    expect(parseEmotion('[1,2]')).toBeNull()
  })
  it('数值越界会被夹到 0..10', () => {
    expect(parseEmotion(JSON.stringify({ blended: { valence: 99, energy: -3 } }))).toEqual({ mood: 'unknown', valence: 10, energy: 0 })
  })
})

describe('parseFatigue', () => {
  it('awake (forced) → 醒着', () => {
    expect(parseFatigue('Fatigue: 8/100 (awake (forced))\nMessages processed: 0\n')).toBe(false)
  })
  it('asleep → 睡着', () => {
    expect(parseFatigue('Fatigue: 95/100 (asleep)\n')).toBe(true)
    expect(parseFatigue('Fatigue: 95/100 (ASLEEP)')).toBe(true)
  })
  it('垃圾输出 → 当作醒着；asleep 只看首行', () => {
    expect(parseFatigue('')).toBe(false)
    expect(parseFatigue('some error')).toBe(false)
    expect(parseFatigue('ok\nstatus: asleep')).toBe(false)
  })
})

describe('parseStatus', () => {
  it('含 "Alma is running" 才算在线', () => {
    expect(parseStatus('✅ Alma is running at http://localhost:23001')).toBe(true)
    expect(parseStatus('❌ Alma is not running')).toBe(false)
    expect(parseStatus('')).toBe(false)
  })
})

describe('parseThreads', () => {
  it('数组 → 只留 id / title / updatedAt', () => {
    const raw = JSON.stringify([
      { id: 'a', title: 'T1', workspaceId: 'w', createdAt: 'c', updatedAt: 'u1', parentThreadId: null },
      { id: 'b', title: '', workspaceId: null, createdAt: 'c', updatedAt: 'u2', parentThreadId: 'a' },
    ])
    expect(parseThreads(raw)).toEqual([
      { id: 'a', title: 'T1', updatedAt: 'u1' },
      { id: 'b', title: '未命名会话', updatedAt: 'u2' },
    ])
  })
  it('非数组 / 坏 JSON / 缺字段 → null', () => {
    expect(parseThreads('{"id":"a"}')).toBeNull()
    expect(parseThreads('not json')).toBeNull()
    expect(parseThreads('[{"id":"a"}]')).toBeNull()
    expect(parseThreads('[null]')).toBeNull()
  })
  it('空数组是合法快照', () => {
    expect(parseThreads('[]')).toEqual([])
  })
})

describe('parseRunStatus', () => {
  const BUSY = JSON.stringify({
    id: 't1',
    title: '桌面宠物',
    busy: true,
    reasons: ['generating'],
    activity: { generating: true, sending: 0, queuedSteers: 0, pendingResumes: 0, backgroundShells: 0, backgroundTasks: 0, goalRunning: false },
    state: 'running',
    endedAt: '2026-12-02T07:19:40.708Z',
  })
  const IDLE = JSON.stringify({
    id: 't2',
    title: '首页',
    busy: false,
    reasons: [],
    activity: { generating: false, sending: 0, queuedSteers: 0, pendingResumes: 0, backgroundShells: 0, backgroundTasks: 0, goalRunning: false },
    state: 'done',
    endedAt: '2026-12-02T05:58:53.260Z',
  })

  it('真实输出：忙 / 不忙', () => {
    expect(parseRunStatus(BUSY)).toMatchObject({ id: 't1', busy: true, state: 'running', reasons: ['generating'], activity: { generating: true } })
    expect(parseRunStatus(IDLE)).toMatchObject({ id: 't2', busy: false, state: 'done', reasons: [] })
  })

  it('缺 id / busy 不是布尔 / 坏 JSON → null', () => {
    expect(parseRunStatus('{"busy":true}')).toBeNull()
    expect(parseRunStatus('{"id":"a","busy":"yes"}')).toBeNull()
    expect(parseRunStatus('nope')).toBeNull()
    expect(parseRunStatus('null')).toBeNull()
  })

  it('activity 缺失或字段是垃圾时按 0 / false 处理，reasons 只留字符串', () => {
    const rs = parseRunStatus(JSON.stringify({ id: 'a', busy: true, reasons: ['generating', 3], activity: { sending: 'x', backgroundTasks: 2 } }))
    expect(rs).not.toBeNull()
    expect(rs!.activity).toEqual({ generating: false, sending: 0, queuedSteers: 0, pendingResumes: 0, backgroundShells: 0, backgroundTasks: 2, goalRunning: false })
    expect(rs!.reasons).toEqual(['generating'])
    expect(parseRunStatus(JSON.stringify({ id: 'b', busy: false }))!.activity.generating).toBe(false)
  })
})
