import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, mergeConfig, positionForCorner, videoSizeFor, windowSizeFor } from '../shared/defaults'

describe('mergeConfig', () => {
  it('垃圾输入 → 全部回默认', () => {
    for (const bad of [null, undefined, 'x', 42, [], true]) {
      expect(mergeConfig(bad)).toEqual(DEFAULT_CONFIG)
    }
  })

  it('部分输入：认得的保留，其余回默认', () => {
    const c = mergeConfig({ petHeight: 300, alwaysOnTop: false, clickSound: false, deepLinks: { thread: 'myapp://t/{id}' } })
    expect(c.petHeight).toBe(300)
    expect(c.alwaysOnTop).toBe(false)
    expect(c.clickSound).toBe(false)
    expect(c.deepLinks.thread).toBe('myapp://t/{id}')
    expect(c.deepLinks.newThread).toBe(DEFAULT_CONFIG.deepLinks.newThread)
    expect(c.launchAtLogin).toBe(DEFAULT_CONFIG.launchAtLogin)
    expect(c.idleLines).toEqual(DEFAULT_CONFIG.idleLines)
  })

  it('clickSound 默认开，非法值回默认', () => {
    expect(DEFAULT_CONFIG.clickSound).toBe(true)
    expect(mergeConfig({ clickSound: 'no' }).clickSound).toBe(true)
  })

  it('非法字段逐个回默认，不影响别的字段', () => {
    const c = mergeConfig({
      petHeight: -5,
      alwaysOnTop: 'yes',
      launchAtLogin: true,
      position: { x: 'a', y: 10 },
      lastMood: 'angry',
      almaBin: 123,
    })
    expect(c.petHeight).toBe(260)
    expect(c.alwaysOnTop).toBe(true)
    expect(c.launchAtLogin).toBe(true)
    expect(c.position).toBeNull()
    expect(c.lastMood).toBe('unknown')
    expect(c.almaBin).toBeNull()
  })

  it('合法的 position / lastMood / almaBin 保留', () => {
    const c = mergeConfig({ position: { x: 10.4, y: 20.6 }, lastMood: 'happy', almaBin: '/opt/alma' })
    expect(c.position).toEqual({ x: 10, y: 21 })
    expect(c.lastMood).toBe('happy')
    expect(c.almaBin).toBe('/opt/alma')
  })

  it('idleLines：去空白、去重、全空则回默认', () => {
    expect(mergeConfig({ idleLines: [' a ', '', 'b', 'a'] }).idleLines).toEqual(['a', 'b'])
    expect(mergeConfig({ idleLines: [] }).idleLines).toEqual(DEFAULT_CONFIG.idleLines)
    expect(mergeConfig({ idleLines: 'hi' }).idleLines).toEqual(DEFAULT_CONFIG.idleLines)
  })

  it('返回的是新对象，不会污染默认值', () => {
    const a = mergeConfig({})
    a.idleLines.push('x')
    a.deepLinks.thread = 'changed'
    expect(DEFAULT_CONFIG.idleLines).not.toContain('x')
    expect(mergeConfig({}).deepLinks.thread).toBe(DEFAULT_CONFIG.deepLinks.thread)
  })
})

describe('窗口几何', () => {
  it('默认 260 高 → 视频 462×260，窗口 502×420', () => {
    expect(videoSizeFor(260)).toEqual({ width: 462, height: 260 })
    expect(windowSizeFor(260, { bubbleAreaHeight: 140, bottomMargin: 20, marginX: 20 })).toEqual({ width: 502, height: 420 })
  })

  it('四个角落的位置', () => {
    const area = { x: 0, y: 25, width: 1440, height: 875 }
    const w = 502
    const h = 420
    expect(positionForCorner('top-right', w, h, 24, 100, area)).toEqual({ x: 1440 - 24 - w, y: 125 })
    expect(positionForCorner('top-left', w, h, 24, 100, area)).toEqual({ x: 24, y: 125 })
    expect(positionForCorner('bottom-right', w, h, 24, 100, area)).toEqual({ x: 1440 - 24 - w, y: 25 + 875 - 100 - h })
    expect(positionForCorner('bottom-left', w, h, 24, 100, area)).toEqual({ x: 24, y: 25 + 875 - 100 - h })
  })

  it('屏幕太小放不下时夹回屏幕内', () => {
    const area = { x: 0, y: 0, width: 300, height: 200 }
    const p = positionForCorner('top-right', 502, 420, 24, 100, area)
    expect(p).toEqual({ x: 0, y: 0 })
  })
})
