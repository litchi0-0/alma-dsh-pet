// 加权选片：纯函数，无 DOM 依赖。
import type { WeightedClip } from '../shared/types'

export type Rng = () => number

/** mulberry32：给定种子得到可复现的随机序列（测试用），运行时用 Math.random */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 剔除不存在的片（缺素材时用），保持原顺序 */
export function filterAvailable(pool: WeightedClip[], isAvailable: (name: string) => boolean): WeightedClip[] {
  return pool.filter((c) => isAvailable(c.name))
}

/**
 * 按 weight 加权随机选一片。
 * - exclude：上一片的片名；池里有多片时避免连续选到同一片
 * - 权重 ≤ 0 的片永不入选；池为空返回 null
 */
export function pickWeighted(pool: WeightedClip[], rng: Rng, exclude?: string | null): WeightedClip | null {
  let candidates = pool.filter((c) => c.weight > 0)
  if (exclude && candidates.length > 1) {
    const filtered = candidates.filter((c) => c.name !== exclude)
    if (filtered.length > 0) candidates = filtered
  }
  if (candidates.length === 0) return null
  const total = candidates.reduce((s, c) => s + c.weight, 0)
  let r = rng() * total
  for (const c of candidates) {
    r -= c.weight
    if (r < 0) return c
  }
  return candidates[candidates.length - 1]
}
