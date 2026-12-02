// threads 快照差分：纯函数。
import type { ThreadInfo } from '../../shared/types'

/**
 * 对比上次快照，返回"有新回复"的线程。
 * - 首次快照（prev 为 null）不报任何东西，避免启动时把历史会话全报一遍
 * - 只看上次快照里已有的线程：新出现的线程不报
 * - updatedAt 变了就算一次
 */
export function diffThreads(prev: ThreadInfo[] | null, next: ThreadInfo[]): ThreadInfo[] {
  if (!prev) return []
  const before = new Map<string, string>()
  for (const t of prev) before.set(t.id, t.updatedAt)
  return next.filter((t) => before.has(t.id) && before.get(t.id) !== t.updatedAt)
}
