// 点击的即时反馈：按下瞬间身体 Q 弹一下 + 嘎嘎一声（dsh-pet 的 click-duck.wav）。
// 两条线分开：这里的反馈零延迟，表情动画（挥手 / 害羞）是另一条线，要等素材解码。
// Q 弹动的是 CSS `scale` 属性，和物理挤压用的 `transform` 互不打架。
export type BounceKind = 'tap' | 'startle'

const STRENGTH: Record<BounceKind, number> = { tap: 0.12, startle: 0.18 }
const DURATION: Record<BounceKind, number> = { tap: 260, startle: 360 }

export class Feedback {
  private readonly petBox: HTMLElement
  private readonly soundUrl: () => Promise<string | null>
  private readonly volume: number
  private readonly throttleMs: number
  private enabledFlag: boolean
  private anim: Animation | null = null
  private audio: HTMLAudioElement | null = null
  private lastSoundAt = -Infinity

  constructor(
    petBox: HTMLElement,
    deps: { soundUrl: () => Promise<string | null>; volume: number; throttleMs: number; enabled: boolean },
  ) {
    this.petBox = petBox
    this.soundUrl = deps.soundUrl
    this.volume = deps.volume
    this.throttleMs = deps.throttleMs
    this.enabledFlag = deps.enabled
  }

  /** 菜单里"点击音效"开关 */
  setEnabled(v: boolean): void {
    this.enabledFlag = v
  }

  get isEnabled(): boolean {
    return this.enabledFlag
  }

  /** 挤压再弹回来：纵向按压变矮变宽，横向（撞墙）变窄变高 */
  bounce(kind: BounceKind, axis: 'x' | 'y' = 'y'): void {
    const s = STRENGTH[kind]
    const squash = axis === 'x' ? `${1 - s} ${1 + s / 2}` : `${1 + s} ${1 - s}`
    const back = axis === 'x' ? `${1 + s / 3} ${1 - s / 3}` : `${1 - s / 3} ${1 + s / 3}`
    this.anim?.cancel()
    this.anim = this.petBox.animate(
      [{ scale: '1 1' }, { scale: squash, offset: 0.2 }, { scale: back, offset: 0.55 }, { scale: '1 1' }],
      { duration: DURATION[kind], easing: 'ease-out' },
    )
  }

  /** 嘎嘎；节流窗口内重复点击不叠音 */
  async click(): Promise<void> {
    if (!this.enabledFlag) return
    const now = performance.now()
    if (now - this.lastSoundAt < this.throttleMs) return
    this.lastSoundAt = now
    try {
      const url = await this.soundUrl()
      if (!url) return
      if (!this.audio) {
        this.audio = new Audio(url)
        this.audio.preload = 'auto'
      }
      this.audio.volume = this.volume
      this.audio.currentTime = 0
      await this.audio.play().catch(() => {})
    } catch {
      /* 没声音也不该报错 */
    }
  }
}
