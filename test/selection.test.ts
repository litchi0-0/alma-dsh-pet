import { describe, expect, it } from 'vitest'
import type { WeightedClip } from '../shared/types'
import { filterAvailable, pickWeighted, seededRng } from '../src/selection'

const pool: WeightedClip[] = [
  { name: 'a', weight: 1 },
  { name: 'b', weight: 3 },
]

describe('pickWeighted', () => {
  it('加权分布：1000 次里 b 约占 75%，相对误差 < 10%', () => {
    const rng = seededRng(42)
    let b = 0
    const N = 1000
    for (let i = 0; i < N; i++) if (pickWeighted(pool, rng)?.name === 'b') b++
    expect(b).toBeGreaterThan(675)
    expect(b).toBeLessThan(825)
  })

  it('不连续选到同一片', () => {
    const rng = seededRng(1)
    let last: string | null = null
    for (let i = 0; i < 500; i++) {
      const c = pickWeighted(pool, rng, last)
      expect(c).not.toBeNull()
      expect(c!.name).not.toBe(last)
      last = c!.name
    }
  })

  it('池里只有一片时允许重复', () => {
    const single: WeightedClip[] = [{ name: 'only', weight: 1 }]
    expect(pickWeighted(single, seededRng(3), 'only')?.name).toBe('only')
  })

  it('权重 ≤ 0 的片永不入选，全为 0 或空池返回 null', () => {
    const rng = seededRng(5)
    const zero: WeightedClip[] = [
      { name: 'a', weight: 1 },
      { name: 'z', weight: 0 },
      { name: 'n', weight: -2 },
    ]
    for (let i = 0; i < 200; i++) expect(pickWeighted(zero, rng)?.name).toBe('a')
    expect(pickWeighted([], rng)).toBeNull()
    expect(pickWeighted([{ name: 'z', weight: 0 }], rng)).toBeNull()
  })

  it('固定种子可复现', () => {
    const seq = (seed: number) => Array.from({ length: 10 }, () => pickWeighted(pool, seededRng(seed))!.name)
    expect(seq(99)).toEqual(seq(99))
  })
})

describe('filterAvailable', () => {
  it('剔除不存在的片并保持顺序', () => {
    const have = new Set(['b', 'c'])
    const out = filterAvailable(
      [
        { name: 'a', weight: 1 },
        { name: 'b', weight: 1 },
        { name: 'c', weight: 1 },
      ],
      (n) => have.has(n),
    )
    expect(out.map((c) => c.name)).toEqual(['b', 'c'])
  })
})
