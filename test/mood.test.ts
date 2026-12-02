import { describe, expect, it } from 'vitest'
import manifestJson from '../assets/manifest.json'
import { parseManifest } from '../shared/manifest'
import { classifyMood, effectiveWeights, randomIntervalMs } from '../src/alma/mood'
import { seededRng } from '../src/selection'

const manifest = parseManifest(manifestJson)
const emo = (valence: number, energy: number) => ({ mood: 'x', valence, energy })

describe('classifyMood', () => {
  it('sleepy：energy ≤ 3 优先级最高', () => {
    expect(classifyMood(emo(8, 3))).toBe('sleepy')
    expect(classifyMood(emo(8, 2))).toBe('sleepy')
    expect(classifyMood(emo(5, 0))).toBe('sleepy')
  })

  it('happy：valence ≥ 7 且 energy ≥ 6', () => {
    expect(classifyMood(emo(7, 6))).toBe('happy')
    expect(classifyMood(emo(10, 10))).toBe('happy')
    expect(classifyMood(emo(7, 5))).toBe('neutral')
    expect(classifyMood(emo(6, 9))).toBe('neutral')
  })

  it('grumpy：valence ≤ 4', () => {
    expect(classifyMood(emo(4, 5))).toBe('grumpy')
    expect(classifyMood(emo(0, 9))).toBe('grumpy')
    expect(classifyMood(emo(5, 4))).toBe('neutral')
  })

  it('拿不到数据 → unknown', () => {
    expect(classifyMood(null)).toBe('unknown')
  })
})

describe('effectiveWeights', () => {
  const { clicks, random } = manifest.animations

  it('happy：clicks 只留开心跃动', () => {
    const out = effectiveWeights('clicks', clicks, 'happy', manifest.mood)
    expect(out.map((c) => c.name)).toEqual(['点击回应-开心跃动'])
  })

  it('grumpy：clicks 只留傲娇生气，random 里东张西望 ×2', () => {
    expect(effectiveWeights('clicks', clicks, 'grumpy', manifest.mood).map((c) => c.name)).toEqual(['点击回应-傲娇生气'])
    const out = effectiveWeights('random', random, 'grumpy', manifest.mood)
    const look = out.find((c) => c.name === '东张西望')!
    expect(look.weight).toBe(6)
    const hum = out.find((c) => c.name === '悠闲哼歌')!
    expect(hum.weight).toBe(2)
  })

  it('sleepy：哈欠 ×4、小憩 ×3', () => {
    const out = effectiveWeights('random', random, 'sleepy', manifest.mood)
    expect(out.find((c) => c.name === '哈欠连天')!.weight).toBe(8)
    expect(out.find((c) => c.name === '原地小憩沉眠')!.weight).toBe(3)
  })

  it('neutral / unknown：原样返回', () => {
    expect(effectiveWeights('random', random, 'neutral', manifest.mood)).toBe(random)
    expect(effectiveWeights('clicks', clicks, 'unknown', manifest.mood)).toBe(clicks)
  })
})

describe('randomIntervalMs', () => {
  const { random } = manifest
  it('范围均匀随机', () => {
    expect(randomIntervalMs(random, 'neutral', manifest.mood, () => 0)).toBe(20000)
    expect(randomIntervalMs(random, 'neutral', manifest.mood, () => 0.5)).toBe(40000)
    expect(randomIntervalMs(random, 'neutral', manifest.mood, () => 1)).toBe(60000)
  })
  it('sleepy 间隔 ×1.5', () => {
    expect(randomIntervalMs(random, 'sleepy', manifest.mood, () => 0.5)).toBe(60000)
  })
  it('固定种子结果可复现', () => {
    const a = randomIntervalMs(random, 'happy', manifest.mood, seededRng(7))
    const b = randomIntervalMs(random, 'happy', manifest.mood, seededRng(7))
    expect(a).toBe(b)
    expect(a).toBeGreaterThanOrEqual(20000)
    expect(a).toBeLessThanOrEqual(60000)
  })
})
