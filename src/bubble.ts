// 头顶气泡：FIFO 队列，最多同时显示 maxVisible 个，到点自动消失，可点击。
export interface BubbleOptions {
  durationMs?: number
  onClick?: () => void
}

interface Entry {
  el: HTMLElement
  timer: number
}

export class BubbleHost {
  private readonly root: HTMLElement
  private readonly maxVisible: number
  private readonly defaultDuration: number
  private readonly queue: { text: string; opts: BubbleOptions }[] = []
  private readonly shown: Entry[] = []

  constructor(root: HTMLElement, maxVisible: number, defaultDuration: number) {
    this.root = root
    this.maxVisible = Math.max(1, maxVisible)
    this.defaultDuration = defaultDuration
  }

  get visibleCount(): number {
    return this.shown.length
  }

  show(text: string, opts: BubbleOptions = {}): void {
    this.queue.push({ text, opts })
    this.pump()
  }

  /** 清掉所有气泡（含排队中的） */
  clear(): void {
    this.queue.length = 0
    for (const e of [...this.shown]) this.dismiss(e)
  }

  /** 可见气泡的包围盒（给鼠标命中用）；没有气泡时返回 null */
  rect(): DOMRect | null {
    let left = Infinity
    let top = Infinity
    let right = -Infinity
    let bottom = -Infinity
    for (const e of this.shown) {
      if (e.el.classList.contains('leaving')) continue
      const r = e.el.getBoundingClientRect()
      left = Math.min(left, r.left)
      top = Math.min(top, r.top)
      right = Math.max(right, r.right)
      bottom = Math.max(bottom, r.bottom)
    }
    return this.shown.length === 0 || left === Infinity ? null : new DOMRect(left, top, right - left, bottom - top)
  }

  private pump(): void {
    while (this.shown.length < this.maxVisible && this.queue.length > 0) {
      const { text, opts } = this.queue.shift()!
      const el = document.createElement('div')
      el.className = opts.onClick ? 'bubble clickable' : 'bubble'
      el.textContent = text
      if (opts.onClick) el.addEventListener('click', () => opts.onClick?.())
      const entry: Entry = { el, timer: 0 }
      entry.timer = window.setTimeout(() => this.dismiss(entry), opts.durationMs ?? this.defaultDuration)
      this.shown.push(entry)
      this.root.appendChild(el)
    }
  }

  private dismiss(entry: Entry): void {
    const idx = this.shown.indexOf(entry)
    if (idx < 0 || entry.el.classList.contains('leaving')) return
    window.clearTimeout(entry.timer)
    this.shown.splice(idx, 1)
    entry.el.classList.add('leaving')
    const finish = () => entry.el.remove()
    entry.el.addEventListener('animationend', finish, { once: true })
    // 兜底：动画事件没来也要移除
    window.setTimeout(finish, 400)
    this.pump()
  }
}
