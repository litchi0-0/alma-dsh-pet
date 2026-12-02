// 解析 alma CLI 的原始输出。纯函数，输入永远是字符串（stdout / HTTP body），解析不出来就返回 null / 默认值。
import type { EmotionSnapshot, RunStatus, ThreadInfo } from '../../shared/types'

function clamp01to10(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(10, v)) : null
}

function emotionFrom(v: unknown): EmotionSnapshot | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const valence = clamp01to10(o.valence)
  const energy = clamp01to10(o.energy)
  if (valence === null || energy === null) return null
  return { mood: typeof o.mood === 'string' ? o.mood : 'unknown', valence, energy }
}

/**
 * `alma emotion get`：
 *   {"base":{"mood":"neutral","energy":5,"valence":5},"context":null,"blended":{"mood":"neutral","valence":5,"energy":5}}
 * 优先 blended，没有就退回 base；都不是合法对象 → null
 */
export function parseEmotion(raw: string): EmotionSnapshot | null {
  try {
    const o = JSON.parse(raw) as unknown
    if (typeof o !== 'object' || o === null) return null
    const root = o as Record<string, unknown>
    return emotionFrom(root.blended) ?? emotionFrom(root.base)
  } catch {
    return null
  }
}

/**
 * `alma fatigue` 首行形如 `Fatigue: 8/100 (awake (forced))`。
 * 含 asleep（不分大小写）判为睡着，其余一律当醒着。
 */
export function parseFatigue(raw: string): boolean {
  const firstLine = raw.split(/\r?\n/, 1)[0] ?? ''
  return /asleep/i.test(firstLine)
}

/** `alma status`：stdout 含 "Alma is running" 才算在线 */
export function parseStatus(raw: string): boolean {
  return /Alma is running/.test(raw)
}

/**
 * `alma threads --all --json`：[{ id, title, workspaceId, createdAt, updatedAt, parentThreadId }]
 * 不是数组、或任何一项缺 id / updatedAt → null（跳过本轮，不清空上次快照）
 */
export function parseThreads(raw: string): ThreadInfo[] | null {
  try {
    const o = JSON.parse(raw) as unknown
    if (!Array.isArray(o)) return null
    const out: ThreadInfo[] = []
    for (const item of o) {
      if (typeof item !== 'object' || item === null) return null
      const t = item as Record<string, unknown>
      if (typeof t.id !== 'string' || typeof t.updatedAt !== 'string') return null
      out.push({ id: t.id, title: typeof t.title === 'string' && t.title ? t.title : '未命名会话', updatedAt: t.updatedAt })
    }
    return out
  } catch {
    return null
  }
}

function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0
}

/**
 * `GET /api/threads/:id/run-status`：
 *   {"id":"…","title":"…","busy":true,"reasons":["generating"],
 *    "activity":{"generating":true,"sending":0,"queuedSteers":0,"pendingResumes":0,"backgroundShells":0,"backgroundTasks":0,"goalRunning":false},
 *    "state":"running","endedAt":"…"}
 * 缺 id / busy 不是布尔 → null
 */
export function parseRunStatus(raw: string): RunStatus | null {
  try {
    const o = JSON.parse(raw) as unknown
    if (typeof o !== 'object' || o === null) return null
    const t = o as Record<string, unknown>
    if (typeof t.id !== 'string' || typeof t.busy !== 'boolean') return null
    const a = (typeof t.activity === 'object' && t.activity !== null ? t.activity : {}) as Record<string, unknown>
    return {
      id: t.id,
      title: typeof t.title === 'string' ? t.title : '',
      busy: t.busy,
      state: typeof t.state === 'string' ? t.state : '',
      reasons: Array.isArray(t.reasons) ? t.reasons.filter((r): r is string => typeof r === 'string') : [],
      activity: {
        generating: a.generating === true,
        sending: count(a.sending),
        queuedSteers: count(a.queuedSteers),
        pendingResumes: count(a.pendingResumes),
        backgroundShells: count(a.backgroundShells),
        backgroundTasks: count(a.backgroundTasks),
        goalRunning: a.goalRunning === true,
      },
    }
  } catch {
    return null
  }
}
