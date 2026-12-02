// Alma 的 run-status → 工作档位。纯函数。
import type { RunStatus, ThreadInfo, WorkState } from '../../shared/types'

/** animations.events.workStatus 的档位索引，对齐 dsh-pet：0 thinking 1 working 2 result 3 waiting 4 success 5 error */
export const WORK_INDEX = { thinking: 0, working: 1, result: 2, waiting: 3, success: 4, error: 5 } as const

/** 单个线程不忙返回 null；忙的话按 activity 挑档位：工具 / 后台任务在跑 = working，模型在生成 = thinking，等输入 = waiting */
export function workStateOf(rs: RunStatus): WorkState | null {
  if (!rs.busy) return null
  const a = rs.activity
  if (a.backgroundShells > 0 || a.backgroundTasks > 0 || a.goalRunning) return 'working'
  if (a.generating) return 'thinking'
  if (a.sending > 0 || a.queuedSteers > 0 || a.pendingResumes > 0) return 'waiting'
  // busy 但 activity 全空（收尾 / 切换档位的瞬间）：按 thinking 算，别让它闪回 idle
  return 'thinking'
}

const RANK: Record<WorkState, number> = { idle: 0, waiting: 1, thinking: 2, working: 3 }

/** 多个线程里挑最忙的那个（working > thinking > waiting）；都不忙 → idle */
export function aggregateWork(list: RunStatus[]): { state: WorkState; threadId: string | null; title: string | null } {
  let best: { state: WorkState; rs: RunStatus } | null = null
  for (const rs of list) {
    const s = workStateOf(rs)
    if (!s) continue
    if (!best || RANK[s] > RANK[best.state]) best = { state: s, rs }
  }
  if (!best) return { state: 'idle', threadId: null, title: null }
  return { state: best.state, threadId: best.rs.id, title: best.rs.title || null }
}

/**
 * 这轮要查 run-status 的线程：最近 recentMs 内更新过的 + 上一轮正忙的（忙的线程 updatedAt 可能一直不变）。
 * 免得每次对所有历史线程挨个发请求。
 */
export function candidatesFor(threads: ThreadInfo[], busyIds: ReadonlySet<string>, nowMs: number, recentMs: number): string[] {
  const out = new Set<string>()
  for (const t of threads) {
    const ts = Date.parse(t.updatedAt)
    if (Number.isFinite(ts) && nowMs - ts <= recentMs) out.add(t.id)
  }
  for (const id of busyIds) out.add(id)
  return [...out]
}
