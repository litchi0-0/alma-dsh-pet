import { describe, expect, it } from 'vitest'
import manifestJson from '../assets/manifest.json'
import { parseManifest } from '../shared/manifest'
import type { Body, Bounds } from '../src/physics'
import { isSettled, squashFor, squashOffset, squashScale, step, throwVelocity } from '../src/physics'

const p = parseManifest(manifestJson).physics
const DT = 1 / 60

function run(body: Body, bounds: Bounds, seconds: number): void {
  const frames = Math.round(seconds / DT)
  for (let i = 0; i < frames; i++) step(body, DT, bounds, p)
}

describe('physics', () => {
  it('自由落体：落地后反弹几次，速度归零并停稳', () => {
    const body: Body = { x: 0, y: 0, vx: 0, vy: 0, onGround: false }
    const bounds: Bounds = { left: -5000, top: -5000, right: 5000, bottom: 500 }
    run(body, bounds, 15) // 0.78 的恢复系数要弹 ~7 秒才停
    expect(body.y).toBe(500)
    expect(body.vy).toBe(0)
    expect(isSettled(body, p)).toBe(true)
  })

  it('落地后水平速度按 groundFriction 指数衰减', () => {
    const body: Body = { x: 0, y: 500, vx: 500, vy: 0, onGround: true }
    const bounds: Bounds = { left: -5000, top: -5000, right: 5000, bottom: 500 }
    run(body, bounds, 1)
    // 500 * e^-2.5 ≈ 41
    expect(body.vx).toBeGreaterThan(20)
    expect(body.vx).toBeLessThan(60)
    expect(body.onGround).toBe(true)
  })

  it('撞左右墙：速度反向且按 restitution 衰减', () => {
    const body: Body = { x: 0, y: 0, vx: -1000, vy: 0, onGround: false }
    const bounds: Bounds = { left: 0, top: -5000, right: 5000, bottom: 100000 }
    const r = step(body, DT, bounds, p)
    expect(body.x).toBe(0)
    expect(body.vx).toBeCloseTo(780, 5)
    expect(r.hit).toBe('left')
    expect(r.impactSpeed).toBeCloseTo(1000, 5)

    const r2 = step({ ...body, x: 5000, vx: 1000 }, DT, bounds, p)
    expect(r2.hit).toBe('right')
  })

  it('撞地：报告 ground 和撞击速度', () => {
    const body: Body = { x: 0, y: 499, vx: 0, vy: 800, onGround: false }
    const bounds: Bounds = { left: -5000, top: -5000, right: 5000, bottom: 500 }
    const r = step(body, DT, bounds, p)
    expect(r.hit).toBe('ground')
    expect(r.impactSpeed).toBeGreaterThan(800)
    expect(body.vy).toBeLessThan(0)
  })

  it('甩出速度按最近 100ms 的轨迹算，再乘 throwPower', () => {
    const samples = [
      { t: 0, x: 0, y: 0 }, // 太早，不计
      { t: 1000, x: 100, y: 50 },
      { t: 1050, x: 200, y: 50 },
      { t: 1100, x: 300, y: 150 },
    ]
    const v = throwVelocity(samples, 1100, 1)
    expect(v.vx).toBeCloseTo(2000, 5)
    expect(v.vy).toBeCloseTo(1000, 5)
    const v2 = throwVelocity(samples, 1100, 0.5)
    expect(v2.vx).toBeCloseTo(1000, 5)
    expect(throwVelocity([], 0, 1)).toEqual({ vx: 0, vy: 0 })
  })

  it('形变量不超过 squashMax', () => {
    expect(squashFor(1_000_000, p)).toBe(p.squashMax)
    expect(squashFor(400, p)).toBeCloseTo(0.1, 5)
    expect(squashFor(0, p)).toBe(0)
  })

  it('挤压后弹性回弹，200ms 后基本归位', () => {
    const amount = squashFor(2000, p)
    expect(squashOffset(amount, 0)).toBeCloseTo(amount, 5)
    expect(Math.abs(squashOffset(amount, 200))).toBeLessThan(amount * 0.05)
    expect(squashOffset(amount, 500)).toBe(0)
    const down = squashScale(amount, 'y')
    expect(down.scaleY).toBeLessThan(1)
    expect(down.scaleX).toBeGreaterThan(1)
    const side = squashScale(amount, 'x')
    expect(side.scaleX).toBeLessThan(1)
    expect(side.scaleY).toBeGreaterThan(1)
  })
})
