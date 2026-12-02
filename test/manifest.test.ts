import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import manifestJson from '../assets/manifest.json'
import { allClipNames, parseManifest } from '../shared/manifest'

const root = join(fileURLToPath(new URL('..', import.meta.url)))
const webmDir = join(root, 'assets/webm')
const manifest = parseManifest(manifestJson)
const POOLS = ['idle', 'drag', 'clicks', 'impacts', 'random'] as const

function fileSize(path: string): number {
  return existsSync(path) ? statSync(path).size : 0
}

describe('manifest', () => {
  it('能通过校验，且恰好 21 段片（16 + 5 段工作状态）', () => {
    expect(allClipNames(manifest)).toHaveLength(21)
    expect(manifest.animations.sleep.start[0].name).toBe('睡觉-开始')
    expect(manifest.animations.events.workStatus.map((c) => c.name)).toEqual([
      '工作状态-思考冒泡',
      '工作状态-忙碌点按',
      '工作状态-清点归档',
      '工作状态-原地踱步张望',
      '工作状态-雀跃庆祝',
      '工作状态-垂头叹气冒汗',
    ])
  })

  it('每个池里的片在 assets/webm/ 都有非空文件', () => {
    const missing: string[] = []
    for (const name of allClipNames(manifest)) {
      if (fileSize(join(webmDir, `${name}.webm`)) === 0) missing.push(name)
    }
    expect(missing).toEqual([])
  })

  it('点击音效在 assets/sound/ 下', () => {
    expect(fileSize(join(root, 'assets', 'sound', manifest.sound.click))).toBeGreaterThan(0)
    expect(manifest.sound.clickVolume).toBe(0.5)
    expect(manifest.sound.clickThrottleMs).toBe(100)
  })

  it('mood 规则引用的片名都存在于对应池', () => {
    const poolNames = new Map<string, Set<string>>()
    const add = (pool: string, names: Iterable<string>) => poolNames.set(pool, new Set(names))
    for (const p of POOLS) add(p, manifest.animations[p].map((c) => c.name))
    add('clicks', manifest.animations.clicks.map((c) => c.name))

    for (const [mood, rule] of Object.entries(manifest.mood)) {
      for (const [pool, pr] of Object.entries(rule.pools ?? {})) {
        const names = poolNames.get(pool)
        expect(names, `mood.${mood}.pools.${pool} 不是已知池`).toBeDefined()
        for (const n of Object.keys(pr.multipliers ?? {})) {
          expect(names!.has(n), `mood.${mood}.${pool} 倍率引用了不存在的片 ${n}`).toBe(true)
        }
        for (const n of pr.only ?? []) {
          expect(names!.has(n), `mood.${mood}.${pool} 白名单引用了不存在的片 ${n}`).toBe(true)
        }
      }
    }
  })

  it('物理参数与 spec 一致', () => {
    expect(manifest.physics).toEqual({
      gravity: 1400,
      restitution: 0.78,
      groundFriction: 2.5,
      throwPower: 1,
      throwMinSpeed: 400,
      settleSpeed: 50,
      squashMax: 0.18,
    })
    expect(manifest.defaults.petHeight).toBe(260)
    expect(manifest.window).toEqual({ bubbleAreaHeight: 140, bottomMargin: 20, marginX: 20 })
  })

  it('托盘图标和许可证都在', () => {
    expect(fileSize(join(root, 'assets/tray.png'))).toBeGreaterThan(0)
    expect(readFileSync(join(webmDir, 'LICENSE-dsh-pet.txt'), 'utf8')).toContain('MIT License')
  })

  it('结构不对时直接抛错', () => {
    expect(() => parseManifest(null)).toThrow()
    expect(() => parseManifest({})).toThrow(/animations/)
    expect(() => parseManifest({ ...manifestJson, animations: { ...manifestJson.animations, idle: [] } })).toThrow(/idle/)
    expect(() => parseManifest({ ...manifestJson, mood: { angry: {} } })).toThrow(/angry/)
    expect(() => parseManifest({ ...manifestJson, animations: { ...manifestJson.animations, clicks: ['a', { name: 'b', weight: 0 }] } })).toThrow(/weight/)
  })

  it('支持 dsh-pet 的裸字符串写法（权重默认 1）', () => {
    const m = parseManifest({ ...manifestJson, animations: { ...manifestJson.animations, idle: ['待机呼吸休闲', '写代码'] } })
    expect(m.animations.idle).toEqual([
      { name: '待机呼吸休闲', weight: 1 },
      { name: '写代码', weight: 1 },
    ])
  })
})
