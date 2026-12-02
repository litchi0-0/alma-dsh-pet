// manifest 校验：主进程从 assets/manifest.json 读、渲染层静态 import、测试直接读，三处都经过这里。
// 池里的片既支持 dsh-pet 的裸字符串写法（权重按 1），也支持 { name, weight }。
import type { ClipPoolName, Corner, Manifest, Mood, MoodRule, MoodRules, WeightedClip } from './types'
import { MOODS } from './types'

const POOL_NAMES: readonly ClipPoolName[] = ['idle', 'drag', 'clicks', 'impacts', 'random']
const CORNERS: readonly Corner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function num(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`manifest: ${path} 必须是有限数字`)
  return v
}

function str(v: unknown, path: string): string {
  if (typeof v !== 'string' || v.length === 0) throw new Error(`manifest: ${path} 必须是非空字符串`)
  return v
}

function clips(v: unknown, path: string): WeightedClip[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error(`manifest: ${path} 必须是非空数组`)
  return v.map((c, i) => {
    if (typeof c === 'string') return { name: c, weight: 1 }
    if (!isObj(c)) throw new Error(`manifest: ${path}[${i}] 必须是字符串或 { name, weight }`)
    const name = str(c.name, `${path}[${i}].name`)
    const weight = c.weight === undefined ? 1 : num(c.weight, `${path}[${i}].weight`)
    if (weight <= 0) throw new Error(`manifest: ${path}[${i}].weight 必须 > 0`)
    return { name, weight }
  })
}

function stringList(v: unknown, path: string): string[] {
  if (!Array.isArray(v) || v.some((s) => typeof s !== 'string')) {
    throw new Error(`manifest: ${path} 必须是字符串数组`)
  }
  return v as string[]
}

function poolRule(v: unknown, path: string) {
  if (!isObj(v)) throw new Error(`manifest: ${path} 必须是对象`)
  const rule: { multipliers?: Record<string, number>; only?: string[] } = {}
  if (v.multipliers !== undefined) {
    if (!isObj(v.multipliers)) throw new Error(`manifest: ${path}.multipliers 必须是对象`)
    const out: Record<string, number> = {}
    for (const [k, val] of Object.entries(v.multipliers)) out[k] = num(val, `${path}.multipliers.${k}`)
    rule.multipliers = out
  }
  if (v.only !== undefined) rule.only = stringList(v.only, `${path}.only`)
  return rule
}

function moodRules(v: unknown): MoodRules {
  if (v === undefined) return {}
  if (!isObj(v)) throw new Error('manifest: mood 必须是对象')
  const rules: MoodRules = {}
  for (const [mood, raw] of Object.entries(v)) {
    if (!(MOODS as readonly string[]).includes(mood)) throw new Error(`manifest: mood.${mood} 不是合法的 mood`)
    if (!isObj(raw)) throw new Error(`manifest: mood.${mood} 必须是对象`)
    const rule: MoodRule = {}
    if (raw.randomIntervalScale !== undefined) {
      rule.randomIntervalScale = num(raw.randomIntervalScale, `mood.${mood}.randomIntervalScale`)
    }
    if (raw.pools !== undefined) {
      if (!isObj(raw.pools)) throw new Error(`manifest: mood.${mood}.pools 必须是对象`)
      const pools: MoodRule['pools'] = {}
      for (const [pool, pr] of Object.entries(raw.pools)) {
        if (!POOL_NAMES.includes(pool as ClipPoolName)) throw new Error(`manifest: mood.${mood}.pools.${pool} 不是合法的池`)
        pools[pool as ClipPoolName] = poolRule(pr, `mood.${mood}.pools.${pool}`)
      }
      rule.pools = pools
    }
    rules[mood as Mood] = rule
  }
  return rules
}

/** 校验并归一化 manifest，任何结构性问题直接抛错（宁可起不来，也不要带病运行） */
export function parseManifest(input: unknown): Manifest {
  if (!isObj(input)) throw new Error('manifest: 根节点必须是对象')
  const a = input.animations
  if (!isObj(a)) throw new Error('manifest: 缺少 animations')
  const ev = isObj(a.events) ? a.events : {}
  const sl = isObj(a.sleep) ? a.sleep : {}
  const d = isObj(input.defaults) ? input.defaults : {}
  const w = isObj(input.window) ? input.window : {}
  const r = isObj(input.random) ? input.random : {}
  const b = isObj(input.bubble) ? input.bubble : {}
  const s = isObj(input.sound) ? input.sound : {}
  const p = isObj(input.physics) ? input.physics : {}
  const src = isObj(input.source) ? input.source : {}

  if (d.corner !== undefined && !CORNERS.includes(d.corner as Corner)) {
    throw new Error(`manifest: defaults.corner "${String(d.corner)}" 不合法`)
  }

  const manifest: Manifest = {
    version: input.version === undefined ? 1 : num(input.version, 'version'),
    source: {
      repo: str(src.repo, 'source.repo'),
      ref: str(src.ref, 'source.ref'),
      dir: str(src.dir, 'source.dir'),
      license: str(src.license, 'source.license'),
      trayIcon: str(src.trayIcon, 'source.trayIcon'),
      clickSound: src.clickSound === undefined ? undefined : str(src.clickSound, 'source.clickSound'),
    },
    defaults: {
      petHeight: d.petHeight === undefined ? 260 : num(d.petHeight, 'defaults.petHeight'),
      corner: (d.corner as Corner | undefined) ?? 'top-right',
      marginX: d.marginX === undefined ? 24 : num(d.marginX, 'defaults.marginX'),
      marginY: d.marginY === undefined ? 100 : num(d.marginY, 'defaults.marginY'),
    },
    window: {
      bubbleAreaHeight: w.bubbleAreaHeight === undefined ? 140 : num(w.bubbleAreaHeight, 'window.bubbleAreaHeight'),
      bottomMargin: w.bottomMargin === undefined ? 20 : num(w.bottomMargin, 'window.bottomMargin'),
      marginX: w.marginX === undefined ? 20 : num(w.marginX, 'window.marginX'),
    },
    physics: {
      gravity: p.gravity === undefined ? 1400 : num(p.gravity, 'physics.gravity'),
      restitution: p.restitution === undefined ? 0.78 : num(p.restitution, 'physics.restitution'),
      groundFriction: p.groundFriction === undefined ? 2.5 : num(p.groundFriction, 'physics.groundFriction'),
      throwPower: p.throwPower === undefined ? 1 : num(p.throwPower, 'physics.throwPower'),
      throwMinSpeed: p.throwMinSpeed === undefined ? 400 : num(p.throwMinSpeed, 'physics.throwMinSpeed'),
      settleSpeed: p.settleSpeed === undefined ? 50 : num(p.settleSpeed, 'physics.settleSpeed'),
      squashMax: p.squashMax === undefined ? 0.18 : num(p.squashMax, 'physics.squashMax'),
    },
    random: {
      intervalMinMs: r.intervalMinMs === undefined ? 20000 : num(r.intervalMinMs, 'random.intervalMinMs'),
      intervalMaxMs: r.intervalMaxMs === undefined ? 60000 : num(r.intervalMaxMs, 'random.intervalMaxMs'),
    },
    bubble: {
      durationMs: b.durationMs === undefined ? 5000 : num(b.durationMs, 'bubble.durationMs'),
      maxVisible: b.maxVisible === undefined ? 2 : num(b.maxVisible, 'bubble.maxVisible'),
    },
    sound: {
      click: s.click === undefined ? 'click-duck.wav' : str(s.click, 'sound.click'),
      clickVolume: s.clickVolume === undefined ? 0.5 : num(s.clickVolume, 'sound.clickVolume'),
      clickThrottleMs: s.clickThrottleMs === undefined ? 100 : num(s.clickThrottleMs, 'sound.clickThrottleMs'),
    },
    animations: {
      idle: clips(a.idle, 'animations.idle'),
      drag: clips(a.drag, 'animations.drag'),
      clicks: clips(a.clicks, 'animations.clicks'),
      impacts: clips(a.impacts, 'animations.impacts'),
      random: clips(a.random, 'animations.random'),
      events: {
        done: clips(ev.done, 'animations.events.done'),
        workStatus: ev.workStatus === undefined ? [] : clips(ev.workStatus, 'animations.events.workStatus'),
      },
      sleep: {
        start: clips(sl.start, 'animations.sleep.start'),
        loop: clips(sl.loop, 'animations.sleep.loop'),
        end: clips(sl.end, 'animations.sleep.end'),
      },
    },
    mood: moodRules(input.mood),
  }

  if (manifest.random.intervalMaxMs < manifest.random.intervalMinMs) {
    throw new Error('manifest: random.intervalMaxMs 不能小于 intervalMinMs')
  }

  return manifest
}

/** manifest 里出现过的所有片名（去重），给拉素材脚本和测试用 */
export function allClipNames(manifest: Manifest): string[] {
  const names = new Set<string>()
  for (const pool of POOL_NAMES) for (const c of manifest.animations[pool]) names.add(c.name)
  for (const c of manifest.animations.events.done) names.add(c.name)
  for (const c of manifest.animations.events.workStatus) names.add(c.name)
  for (const phase of ['start', 'loop', 'end'] as const) {
    for (const c of manifest.animations.sleep[phase]) names.add(c.name)
  }
  return [...names]
}
