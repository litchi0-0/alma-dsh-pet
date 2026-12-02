// Alma 情绪 → mood 类别 → 各动画池的有效权重。纯函数。
import type { ClipPoolName, EmotionSnapshot, Mood, MoodRules, WeightedClip } from '../../shared/types'
import type { Rng } from '../selection'

/**
 * 判定顺序 sleepy → happy → grumpy → neutral，先命中先得。
 * energy ≤ 3 → sleepy；valence ≥ 7 且 energy ≥ 6 → happy；valence ≤ 4 → grumpy；其余 neutral。
 */
export function classifyMood(e: EmotionSnapshot | null): Mood {
  if (!e) return 'unknown'
  if (e.energy <= 3) return 'sleepy'
  if (e.valence >= 7 && e.energy >= 6) return 'happy'
  if (e.valence <= 4) return 'grumpy'
  return 'neutral'
}

/** 某个 mood 下某个池的有效权重（应用倍率 / 白名单）；没有规则就原样返回 */
export function effectiveWeights(pool: ClipPoolName, clips: WeightedClip[], mood: Mood, rules: MoodRules): WeightedClip[] {
  const rule = rules[mood]?.pools?.[pool]
  if (!rule) return clips
  let out = clips
  if (rule.only) {
    const allow = new Set(rule.only)
    const filtered = clips.filter((c) => allow.has(c.name))
    if (filtered.length > 0) out = filtered
  }
  if (rule.multipliers) {
    out = out.map((c) => {
      const m = rule.multipliers![c.name]
      return m === undefined ? c : { ...c, weight: c.weight * m }
    })
  }
  return out
}

/** 随机小动作的间隔：[min, max] 均匀随机 × mood 的倍率（sleepy ×1.5 = 更懒） */
export function randomIntervalMs(
  range: { intervalMinMs: number; intervalMaxMs: number },
  mood: Mood,
  rules: MoodRules,
  rng: Rng,
): number {
  const span = Math.max(0, range.intervalMaxMs - range.intervalMinMs)
  const scale = rules[mood]?.randomIntervalScale ?? 1
  return Math.round((range.intervalMinMs + rng() * span) * scale)
}
