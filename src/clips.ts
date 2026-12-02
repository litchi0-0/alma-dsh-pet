// 双 <video> 交替播放：当前片快结束时把下一片预热到另一个元素里（隐藏着播），切换时不用等解码。
export function clipUrl(name: string): string {
  return `./webm/${encodeURIComponent(name)}.webm`
}

/** "不活动的那个元素已经预热好同一片"的判断阈值：readyState ≥ HAVE_CURRENT_DATA */
const READY_ENOUGH = 2

export class ClipPlayer {
  /** 一次性片段播完时回调（循环片不会触发） */
  onEnded: ((name: string) => void) | null = null
  /** 一次性片段只剩 ~0.25s 时回调，用来预热下一片 */
  onNearlyEnded: ((name: string) => void) | null = null
  /** 素材加载失败时回调；该片会被标记为不可用 */
  onError: ((name: string) => void) | null = null

  private readonly videos: [HTMLVideoElement, HTMLVideoElement]
  private active = 0
  private currentName: string | null = null
  private currentLoop = true
  private playToken = 0
  private prewarmedFor: string | null = null
  private readonly unavailable = new Set<string>()
  private readonly warned = new Set<string>()

  constructor(a: HTMLVideoElement, b: HTMLVideoElement) {
    this.videos = [a, b]
    this.videos[1].classList.add('hidden')
    for (const v of this.videos) {
      v.muted = true
      v.playsInline = true
      v.addEventListener('ended', () => {
        if (v === this.activeVideo && this.currentName) this.onEnded?.(this.currentName)
      })
      v.addEventListener('error', () => {
        const name = v.dataset.clip
        if (name) this.markUnavailable(name)
      })
    }
  }

  get current(): string | null {
    return this.currentName
  }

  get looping(): boolean {
    return this.currentLoop
  }

  isAvailable(name: string): boolean {
    return !this.unavailable.has(name)
  }

  /** 给选片用的可用性判断 */
  availabilityFilter = (name: string): boolean => this.isAvailable(name)

  private get activeVideo(): HTMLVideoElement {
    return this.videos[this.active]
  }

  private markUnavailable(name: string): void {
    this.unavailable.add(name)
    if (!this.warned.has(name)) {
      this.warned.add(name)
      console.warn(`[alma-dsh-pet] 素材缺失或无法播放：${name}`)
    }
    this.onError?.(name)
  }

  /** 切到某片并播放。loop=false 时播完触发 onEnded。 */
  async play(name: string, loop: boolean): Promise<boolean> {
    if (!this.isAvailable(name)) return false
    const cur = this.activeVideo
    if (this.currentName === name && this.currentLoop === loop) {
      if (cur.paused) void cur.play().catch(() => {})
      return true
    }
    const token = ++this.playToken
    const idx = 1 - this.active
    const next = this.videos[idx]
    const reusable = next.dataset.clip === name && next.loop === loop && next.readyState >= READY_ENOUGH
    if (!reusable) {
      next.dataset.clip = name
      next.loop = loop
      next.src = clipUrl(name)
    } else if (!loop) {
      next.currentTime = 0
    }
    try {
      await next.play()
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return false
      this.markUnavailable(name)
      return false
    }
    if (token !== this.playToken) return false
    this.active = idx
    this.currentName = name
    this.currentLoop = loop
    this.prewarmedFor = null
    next.classList.remove('hidden')
    if (cur !== next) {
      cur.classList.add('hidden')
      cur.pause()
    }
    if (!loop) this.watchNearlyEnded(next)
    return true
  }

  /** 一次性片段剩 ~0.25s 时通知控制层预热下一片 */
  private watchNearlyEnded(v: HTMLVideoElement): void {
    if (typeof v.requestVideoFrameCallback !== 'function') return
    const check = () => {
      if (v !== this.activeVideo || this.currentLoop) return
      const left = (v.duration || 0) - v.currentTime
      if (left > 0 && left <= 0.25) {
        if (this.currentName) this.onNearlyEnded?.(this.currentName)
        return
      }
      v.requestVideoFrameCallback(check)
    }
    v.requestVideoFrameCallback(check)
  }

  /** 把下一片放到不活动的元素里隐藏着播，之后 play(name) 就能瞬间切过去 */
  prewarm(name: string, loop: boolean): void {
    if (!this.isAvailable(name) || this.currentName === name) return
    const v = this.videos[1 - this.active]
    if (this.prewarmedFor === name && !v.paused) return
    v.dataset.clip = name
    v.loop = loop
    v.src = clipUrl(name)
    this.prewarmedFor = name
    void v.play().catch(() => {})
  }

  stop(): void {
    this.playToken++
    for (const v of this.videos) v.pause()
  }
}
