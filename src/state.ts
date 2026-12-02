// PetController：状态机 + 拖拽 / 甩抛 / 点击 / 睡眠 / 工作状态 / Alma 事件处理。碰 DOM 和 window.pet 的代码都在这。
import type { AlmaEvent, ClipPoolName, Manifest, MenuAction, Mood, PetApi, PhysicsParams, Rect, WeightedClip, WorkState } from '../shared/types'
import { effectiveWeights, randomIntervalMs } from './alma/mood'
import { WORK_INDEX } from './alma/work'
import type { BubbleHost } from './bubble'
import type { ClipPlayer } from './clips'
import type { Feedback } from './feedback'
import { MouseIgnoreController } from './hit'
import { isSettled, squashFor, squashOffset, squashScale, step, throwVelocity, type Body, type Bounds, type HitSide, type VelocitySample } from './physics'
import { filterAvailable, pickWeighted, type Rng } from './selection'

export type PetState = 'idle' | 'random' | 'drag' | 'fly' | 'react' | 'work' | 'sleep'
export type SleepPhase = 'start' | 'loop' | 'end'

/** 一组片 + 它在 mood 规则里对应的池（events.* / sleep.* 没有 mood 规则，借 idle 的空规则） */
interface ClipSource {
  key: string
  clips: WeightedClip[]
  rulesPool: ClipPoolName
}

export interface ControllerDeps {
  api: PetApi
  manifest: Manifest
  petBox: HTMLElement
  player: ClipPlayer
  bubbles: BubbleHost
  /** 按下瞬间的 Q 弹 + 嘎嘎声 */
  feedback: Feedback
  initialMood: Mood
  idleLines: readonly string[]
  rng?: Rng
  log?: (msg: string) => void
}

const CLICK_MAX_MOVE_PX = 6
const DRAG_START_PX = 6
/** 撞击速度低于这个不播撞击动画（轻碰不算） */
const IMPACT_MIN_SPEED = 300
const SQUASH_MS = 400

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export class PetController {
  state: PetState = 'idle'
  mood: Mood
  /** 逻辑上的"睡着"，和 state 分开：睡着时被拖拽，state 会短暂变成 drag */
  asleep = false
  /** Alma 当前在干什么（来自 run-status 轮询）；非 idle 时待机动画换成对应的工作状态动画 */
  working: WorkState = 'idle'

  private readonly deps: ControllerDeps
  private readonly P: PhysicsParams
  private readonly rng: Rng
  private readonly log: (msg: string) => void
  private readonly mouse: MouseIgnoreController
  private readonly lastClip = new Map<string, string>()

  private sleepPhase: SleepPhase = 'start'
  private randomTimer = 0
  private raf = 0
  private lastFrame = 0
  private body: Body | null = null
  private bounds: Bounds | null = null
  private winPos: { x: number; y: number } | null = null
  private winSize: { width: number; height: number } | null = null
  private area: Rect | null = null
  private dragFromSleep = false
  private pointerStart: { x: number; y: number; t: number } | null = null
  private dragMoved = false
  private lastClient: { x: number; y: number } | null = null
  private samples: VelocitySample[] = []
  private squash: { amount: number; axis: 'x' | 'y'; startedAt: number } | null = null
  private impactPlaying = false
  private offlineNotified = false

  constructor(deps: ControllerDeps) {
    this.deps = deps
    this.mood = deps.initialMood
    this.P = deps.manifest.physics
    this.rng = deps.rng ?? Math.random
    this.log = deps.log ?? (() => {})
    this.mouse = new MouseIgnoreController(
      { pet: deps.petBox, bubbles: () => deps.bubbles.rect() },
      (ignore) => deps.api.setIgnoreMouse(ignore),
    )
    this.bindPointer()
  }

  async start(): Promise<void> {
    await this.enterIdle()
  }

  // ---------- 选片 ----------

  private source(pool: ClipPoolName): ClipSource {
    return { key: pool, clips: this.deps.manifest.animations[pool], rulesPool: pool }
  }

  private sourceEventsDone(): ClipSource {
    return { key: 'events.done', clips: this.deps.manifest.animations.events.done, rulesPool: 'idle' }
  }

  private sourceSleep(phase: SleepPhase): ClipSource {
    return { key: `sleep.${phase}`, clips: this.deps.manifest.animations.sleep[phase], rulesPool: 'idle' }
  }

  /** 工作状态档位 → workStatus 池里对应的那一片（dsh-pet 的 workStatus 是按档位排的数组，每档一片） */
  private sourceWork(state: WorkState): ClipSource {
    if (state === 'idle') return { key: 'work.idle', clips: [], rulesPool: 'idle' }
    const entry = this.deps.manifest.animations.events.workStatus[WORK_INDEX[state]]
    return { key: `work.${state}`, clips: entry ? [entry] : [], rulesPool: 'idle' }
  }

  private pick(src: ClipSource): WeightedClip | null {
    const weighted = effectiveWeights(src.rulesPool, src.clips, this.mood, this.deps.manifest.mood)
    const avail = filterAvailable(weighted, this.deps.player.availabilityFilter)
    return pickWeighted(avail, this.rng, this.lastClip.get(src.key))
  }

  private async playSource(src: ClipSource, loop: boolean): Promise<string | null> {
    const c = this.pick(src)
    if (!c) {
      this.log(`池 ${src.key} 没有可用素材`)
      return null
    }
    this.lastClip.set(src.key, c.name)
    const ok = await this.deps.player.play(c.name, loop)
    return ok ? c.name : null
  }

  private prewarmIdle(): void {
    const c = this.pick(this.source('idle'))
    if (c) this.deps.player.prewarm(c.name, true)
  }

  // ---------- 状态迁移 ----------

  /** 回待机：Alma 正忙的话进工作状态，不忙才真的待机 */
  private async enterIdle(): Promise<void> {
    this.cancelRandom()
    if (this.working !== 'idle' && !this.asleep) return this.enterWork()
    this.state = 'idle'
    this.scheduleRandom()
    if (!(await this.playSource(this.source('idle'), true))) {
      // idle 片都放不出来：退而求其次随便找一片能放的
      const any = this.pick(this.source('random'))
      if (any) await this.deps.player.play(any.name, true)
    }
  }

  /** 工作状态：播对应档位的片，播完再播（池里多片就轮换）；不随机小动作 */
  private async enterWork(): Promise<void> {
    this.cancelRandom()
    this.stopRaf()
    this.state = 'work'
    const src = this.sourceWork(this.working)
    if (src.clips.length === 0) {
      // 这个档位没配片：退回待机片但保持工作状态
      await this.playSource(this.source('idle'), true)
      return
    }
    if (!(await this.playSource(src, false))) await this.playSource(this.source('idle'), true)
  }

  private scheduleRandom(): void {
    this.cancelRandom()
    const ms = randomIntervalMs(this.deps.manifest.random, this.mood, this.deps.manifest.mood, this.rng)
    this.randomTimer = window.setTimeout(() => void this.enterRandom(), ms)
  }

  private cancelRandom(): void {
    if (this.randomTimer) {
      window.clearTimeout(this.randomTimer)
      this.randomTimer = 0
    }
  }

  private async enterRandom(): Promise<void> {
    this.randomTimer = 0
    if (this.state !== 'idle' || this.asleep) return
    this.state = 'random'
    if (!(await this.playSource(this.source('random'), false))) await this.enterIdle()
  }

  private async enterReact(src: ClipSource): Promise<void> {
    this.cancelRandom()
    this.state = 'react'
    if (!(await this.playSource(src, false))) await this.enterIdle()
  }

  private async enterDrag(): Promise<void> {
    this.cancelRandom()
    this.stopRaf()
    this.state = 'drag'
    this.impactPlaying = false
    await this.playSource(this.source('drag'), true)
  }

  /** 松手但没甩出去：回原状态 */
  private async releaseDrag(): Promise<void> {
    this.deps.api.persistPosition()
    if (this.asleep) await this.startSleepPhase('loop')
    else await this.enterIdle()
  }

  private async enterFly(v: { vx: number; vy: number }): Promise<void> {
    this.state = 'fly'
    this.impactPlaying = false
    const start = this.winPos ?? (await this.deps.api.getBounds())
    const area = this.area ?? (await this.deps.api.getDisplayArea())
    const size = this.winSize ?? (await this.deps.api.getBounds())
    this.winPos = { x: start.x, y: start.y }
    this.winSize = { width: size.width, height: size.height }
    this.area = area
    this.body = { x: start.x, y: start.y, vx: v.vx, vy: v.vy, onGround: false }
    this.bounds = {
      left: area.x,
      top: area.y,
      right: area.x + area.width - size.width,
      bottom: area.y + area.height - size.height,
    }
    await this.playSource(this.source('drag'), true)
    this.lastFrame = performance.now()
    this.stopRaf()
    this.raf = requestAnimationFrame(this.tick)
  }

  private stopRaf(): void {
    if (this.raf) {
      cancelAnimationFrame(this.raf)
      this.raf = 0
    }
  }

  private tick = (now: number): void => {
    this.raf = 0
    if (this.state === 'fly' && this.body && this.bounds) {
      const dt = (now - this.lastFrame) / 1000
      this.lastFrame = now
      const res = step(this.body, dt, this.bounds, this.P)
      const x = Math.round(this.body.x)
      const y = Math.round(this.body.y)
      this.winPos = { x, y }
      this.deps.api.setPosition({ x, y })
      if (res.hit && res.impactSpeed > IMPACT_MIN_SPEED) this.onImpact(res.hit, res.impactSpeed)
      this.applySquash(now)
      if (isSettled(this.body, this.P)) {
        this.body = null
        void this.settle()
      }
    } else {
      this.applySquash(now)
    }
    // 还在飞、或者挤压回弹没播完，就继续下一帧
    if (this.squash || (this.state === 'fly' && this.body)) this.raf = requestAnimationFrame(this.tick)
  }

  private onImpact(side: HitSide, speed: number): void {
    this.squash = { amount: squashFor(speed, this.P), axis: side === 'ground' || side === 'ceiling' ? 'y' : 'x', startedAt: performance.now() }
    if (!this.impactPlaying) {
      this.impactPlaying = true
      void this.playSource(this.source('impacts'), false)
    }
  }

  private applySquash(now: number): void {
    if (!this.squash) return
    const t = now - this.squash.startedAt
    const s = squashScale(squashOffset(this.squash.amount, t), this.squash.axis)
    this.deps.petBox.style.transform = `scale(${s.scaleX.toFixed(4)}, ${s.scaleY.toFixed(4)})`
    if (t >= SQUASH_MS) {
      this.squash = null
      this.deps.petBox.style.transform = ''
    }
  }

  private async settle(): Promise<void> {
    this.deps.api.persistPosition()
    if (this.asleep) await this.startSleepPhase('loop')
    else await this.enterIdle()
  }

  // ---------- 睡眠 ----------

  private async enterSleep(byAlma: boolean): Promise<void> {
    if (this.asleep) return
    this.asleep = true
    if (this.state === 'drag' || this.state === 'fly') {
      // 正在被拖着 / 飞着：等松手或落地（releaseDrag / settle 会看到 asleep）再睡
      return
    }
    if (!byAlma) this.deps.api.almaSleep()
    await this.startSleepPhase('start')
  }

  private async startSleepPhase(phase: SleepPhase): Promise<void> {
    this.cancelRandom()
    this.stopRaf()
    this.state = 'sleep'
    this.sleepPhase = phase
    if (await this.playSource(this.sourceSleep(phase), phase === 'loop')) return
    if (phase === 'start') {
      await this.startSleepPhase('loop')
      return
    }
    // loop / end 的片放不出来：直接当醒着
    this.asleep = false
    await this.enterIdle()
  }

  private async exitSleep(byUser: boolean): Promise<void> {
    if (!this.asleep) return
    this.asleep = false
    if (byUser) this.deps.api.almaWake()
    this.stopRaf()
    this.body = null
    await this.startSleepPhase('end')
  }

  private async onSleepClipEnded(): Promise<void> {
    if (this.asleep) {
      if (this.sleepPhase === 'start') await this.startSleepPhase('loop')
      return
    }
    await this.enterIdle()
  }

  // ---------- 片段回调 ----------

  onClipEnded(_name: string): void {
    switch (this.state) {
      case 'random':
        void this.enterIdle()
        break
      case 'react':
        // 回应播完：Alma 还在忙就回去干活，否则待机
        void (this.working !== 'idle' && !this.asleep ? this.enterWork() : this.enterIdle())
        break
      case 'work':
        // 工作片播完接着播（池里多片就轮换）
        void this.enterWork()
        break
      case 'fly':
        // 撞击片播完，继续飞（悬空片）
        this.impactPlaying = false
        if (this.body) void this.playSource(this.source('drag'), true)
        break
      case 'sleep':
        void this.onSleepClipEnded()
        break
      case 'drag':
      case 'idle':
        break
    }
  }

  onClipError(name: string): void {
    if (this.state === 'sleep') void this.startSleepPhase(this.asleep ? this.sleepPhase : 'end')
    else if (this.state === 'idle') void this.enterIdle()
    else if (this.state === 'work') void this.enterWork()
    else this.onClipEnded(name)
  }

  onNearlyEnded(): void {
    this.prewarmIdle()
  }

  // ---------- 指针 ----------

  private bindPointer(): void {
    const { petBox } = this.deps
    document.addEventListener('mousemove', (e) => this.mouse.update(e.clientX, e.clientY))
    petBox.addEventListener('pointerdown', (e) => this.onPointerDown(e))
    petBox.addEventListener('pointermove', (e) => this.onPointerMove(e))
    petBox.addEventListener('pointerup', (e) => this.onPointerUp(e))
    petBox.addEventListener('pointercancel', () => this.onPointerCancel())
    petBox.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.deps.api.contextMenu({ sleeping: this.asleep })
    })
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || this.pointerStart) return
    // 按下就给反馈：身体 Q 弹一下 + 嘎嘎一声，不等素材解码
    this.deps.feedback.bounce('tap')
    void this.deps.feedback.click()
    this.dragFromSleep = this.asleep
    this.pointerStart = { x: e.clientX, y: e.clientY, t: e.timeStamp }
    this.lastClient = { x: e.clientX, y: e.clientY }
    this.samples = [{ t: e.timeStamp, x: e.screenX, y: e.screenY }]
    this.dragMoved = false
    try {
      this.deps.petBox.setPointerCapture(e.pointerId)
    } catch {
      /* 没拿到 capture 也能拖，只是出窗口就断 */
    }
    this.mouse.setForceCapture(true)
    this.winPos = null
    this.area = null
    this.winSize = null
    void this.prepareDrag()
  }

  private async prepareDrag(): Promise<void> {
    const [b, a] = await Promise.all([this.deps.api.getBounds(), this.deps.api.getDisplayArea()])
    this.winPos = { x: b.x, y: b.y }
    this.winSize = { width: b.width, height: b.height }
    this.area = a
  }

  private pushSample(e: PointerEvent): void {
    this.samples.push({ t: e.timeStamp, x: e.screenX, y: e.screenY })
    const cutoff = e.timeStamp - 200
    while (this.samples.length > 2 && this.samples[0].t < cutoff) this.samples.shift()
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.pointerStart) return
    this.pushSample(e)
    if (!this.dragMoved && Math.hypot(e.clientX - this.pointerStart.x, e.clientY - this.pointerStart.y) >= DRAG_START_PX) {
      this.dragMoved = true
      void this.enterDrag()
    }
    if (this.state === 'drag') {
      const last = this.lastClient
      if (this.winPos && this.area && this.winSize && last) {
        const nx = clamp(this.winPos.x + (e.clientX - last.x), this.area.x, this.area.x + this.area.width - this.winSize.width)
        const ny = clamp(this.winPos.y + (e.clientY - last.y), this.area.y, this.area.y + this.area.height - this.winSize.height)
        this.winPos = { x: Math.round(nx), y: Math.round(ny) }
        this.deps.api.setPosition(this.winPos)
      }
    }
    this.lastClient = { x: e.clientX, y: e.clientY }
  }

  private async onPointerUp(e: PointerEvent): Promise<void> {
    const start = this.pointerStart
    if (!start) return
    this.pushSample(e)
    this.pointerStart = null
    try {
      this.deps.petBox.releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    this.mouse.setForceCapture(false)

    const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y)
    if (moved < CLICK_MAX_MOVE_PX) {
      void this.handleClick()
      return
    }
    if (this.state !== 'drag') return
    const v = throwVelocity(this.samples, e.timeStamp, this.P.throwPower)
    if (Math.hypot(v.vx, v.vy) >= this.P.throwMinSpeed) await this.enterFly(v)
    else await this.releaseDrag()
  }

  private async onPointerCancel(): Promise<void> {
    this.pointerStart = null
    this.mouse.setForceCapture(false)
    if (this.state === 'drag') await this.releaseDrag()
  }

  private async handleClick(): Promise<void> {
    if (this.state === 'fly') return
    if (this.asleep || this.dragFromSleep) {
      this.dragFromSleep = false
      await this.exitSleep(true)
      return
    }
    // Alma 正在干活：按下时的 Q 弹 + 嘎嘎已经给过了，不再插播完整表情动画
    if (this.working !== 'idle' && this.state === 'work') return
    await this.enterReact(this.source('clicks'))
  }

  // ---------- 菜单 / Alma 事件 ----------

  onMenu(m: MenuAction): void {
    switch (m.action) {
      case 'say': {
        const lines = this.deps.idleLines
        if (lines.length) this.deps.bubbles.show(lines[Math.floor(this.rng() * lines.length)])
        break
      }
      case 'sleep-toggle':
        if (this.asleep) void this.exitSleep(true)
        else void this.enterSleep(false)
        break
      case 'reset-position':
        this.onResetPosition()
        break
      case 'set-click-sound':
        this.deps.feedback.setEnabled(m.enabled)
        break
    }
  }

  private onResetPosition(): void {
    this.pointerStart = null
    this.dragMoved = false
    this.mouse.setForceCapture(false)
    this.stopRaf()
    this.body = null
    if (this.state === 'drag' || this.state === 'fly') {
      if (this.asleep) void this.startSleepPhase('loop')
      else void this.enterIdle()
    }
  }

  onAlmaEvent(e: AlmaEvent): void {
    switch (e.type) {
      case 'mood':
        // 不打断正在播的动作，只影响下一次选片
        this.mood = e.mood
        break
      case 'thread:updated':
        this.onThreadUpdated(e.id, e.title)
        break
      case 'alma:offline':
        if (!this.offlineNotified) {
          this.offlineNotified = true
          this.deps.bubbles.show('Alma 没在跑……')
        }
        break
      case 'alma:online':
        this.offlineNotified = false
        break
      case 'sleep':
        void this.enterSleep(true)
        break
      case 'wake':
        void this.exitSleep(false)
        break
      case 'work':
        this.onWork(e.state)
        break
    }
  }

  /** Alma 开始 / 停止干活：正在待机或随机动作时立刻切工作片；拖拽 / 飞行 / 回应中的等它们结束再说 */
  private onWork(state: WorkState): void {
    const was = this.working
    this.working = state
    if (state === 'idle') {
      if (this.state === 'work') void this.enterIdle()
      return
    }
    if (was === 'idle' && (this.state === 'idle' || this.state === 'random')) void this.enterWork()
    else if (this.state === 'work' && was !== state) void this.enterWork()
  }

  private onThreadUpdated(id: string, title: string): void {
    if (this.asleep) return // 睡着：不动、不冒泡（系统通知由主进程照发）
    this.deps.bubbles.show(`「${title}」有新回复`, { onClick: () => this.deps.api.openThread(id) })
    if (this.state === 'idle' || this.state === 'random' || this.state === 'work') {
      void this.enterReact(this.sourceEventsDone())
    }
  }
}
