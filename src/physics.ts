// 抛掷 / 反弹 / 摩擦 / 挤压拉伸：纯函数，无 DOM 依赖。坐标全部是屏幕坐标（dip）下的窗口左上角。
import type { PhysicsParams } from '../shared/types'

export interface Body {
  x: number
  y: number
  vx: number
  vy: number
  onGround: boolean
}

/** 窗口左上角允许的活动范围：x ∈ [left, right]，y ∈ [top, bottom] */
export interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

export type HitSide = 'ground' | 'ceiling' | 'left' | 'right'

export interface StepResult {
  /** 这一帧撞到的边（同时撞地撞墙时取墙） */
  hit: HitSide | null
  /** 撞击前的速度大小 px/s（没撞或太轻时为 0） */
  impactSpeed: number
}

export interface VelocitySample {
  /** ms */
  t: number
  x: number
  y: number
}

/** 单帧最大步长，防止掉帧时穿墙 */
export const MAX_DT = 1 / 30
/** 计算甩出速度时回看的窗口 */
export const THROW_WINDOW_MS = 100

export function step(body: Body, dt: number, bounds: Bounds, p: PhysicsParams): StepResult {
  const h = Math.min(Math.max(dt, 0), MAX_DT)
  let hit: HitSide | null = null
  let impactSpeed = 0

  body.vy += p.gravity * h
  body.x += body.vx * h
  body.y += body.vy * h

  // 地面
  if (body.y >= bounds.bottom) {
    body.y = bounds.bottom
    const incoming = body.vy
    if (incoming > p.settleSpeed) {
      body.vy = -incoming * p.restitution
      hit = 'ground'
      impactSpeed = incoming
    } else {
      body.vy = 0
    }
    body.onGround = true
  } else if (body.y <= bounds.top) {
    body.y = bounds.top
    if (body.vy < 0) {
      const incoming = -body.vy
      body.vy = incoming * p.restitution
      if (incoming > p.settleSpeed) {
        hit = 'ceiling'
        impactSpeed = incoming
      }
    }
    body.onGround = false
  } else {
    body.onGround = false
  }

  // 左右墙
  if (body.x <= bounds.left) {
    body.x = bounds.left
    if (body.vx < 0) {
      const incoming = -body.vx
      body.vx = incoming * p.restitution
      if (incoming > p.settleSpeed) {
        hit = 'left'
        impactSpeed = Math.max(impactSpeed, incoming)
      }
    }
  } else if (body.x >= bounds.right) {
    body.x = bounds.right
    if (body.vx > 0) {
      const incoming = body.vx
      body.vx = -incoming * p.restitution
      if (incoming > p.settleSpeed) {
        hit = 'right'
        impactSpeed = Math.max(impactSpeed, incoming)
      }
    }
  }

  // 落地后水平速度指数衰减
  if (body.onGround) body.vx *= Math.exp(-p.groundFriction * h)

  return { hit, impactSpeed }
}

export function isSettled(body: Body, p: PhysicsParams): boolean {
  return body.onGround && Math.abs(body.vx) < p.settleSpeed && Math.abs(body.vy) < p.settleSpeed
}

/** 用最近 ~100ms 的指针轨迹算松手速度（px/s）× throwPower；样本不足返回 0 */
export function throwVelocity(samples: VelocitySample[], nowMs: number, throwPower: number): { vx: number; vy: number } {
  const since = nowMs - THROW_WINDOW_MS
  const recent = samples.filter((s) => s.t >= since && s.t <= nowMs)
  if (recent.length < 2) return { vx: 0, vy: 0 }
  const first = recent[0]
  const last = recent[recent.length - 1]
  const span = (last.t - first.t) / 1000
  if (span <= 0) return { vx: 0, vy: 0 }
  return {
    vx: ((last.x - first.x) / span) * throwPower,
    vy: ((last.y - first.y) / span) * throwPower,
  }
}

/** 撞击形变量：|v| / 4000，封顶 squashMax */
export function squashFor(speed: number, p: PhysicsParams): number {
  return Math.min(p.squashMax, Math.abs(speed) / 4000)
}

/** 撞击后 t 毫秒时的形变偏移：从 amount 开始弹性回弹到 0（约 200ms 内基本归位） */
export function squashOffset(amount: number, tMs: number): number {
  if (!(amount > 0) || tMs < 0) return 0
  if (tMs >= 400) return 0
  return amount * Math.exp(-tMs / 70) * Math.cos(tMs / 45)
}

/** 把形变偏移变成 scaleX / scaleY：纵向撞击压扁变宽，横向撞击压窄变高 */
export function squashScale(offset: number, axis: 'x' | 'y'): { scaleX: number; scaleY: number } {
  return axis === 'y' ? { scaleX: 1 + offset, scaleY: 1 - offset } : { scaleX: 1 - offset, scaleY: 1 + offset }
}
