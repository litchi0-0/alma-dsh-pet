// 鼠标命中（包围盒级别）：指针在宠物或气泡上时窗口要接住鼠标，其余透明区域放行给后面的窗口。

export interface HitTargets {
  pet: HTMLElement
  bubbles: () => DOMRect | null
}

export function pointInRect(x: number, y: number, r: DOMRect): boolean {
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
}

/** 指针是否落在宠物 / 气泡上 */
export function isPointerOver(x: number, y: number, targets: HitTargets): boolean {
  if (pointInRect(x, y, targets.pet.getBoundingClientRect())) return true
  const b = targets.bubbles()
  return b !== null && pointInRect(x, y, b)
}

/**
 * 管理鼠标穿透开关：每次 mousemove 算一次，只在状态变化时才通知主进程。
 * forceCapture = true 时（拖拽中）始终接住鼠标。
 */
export class MouseIgnoreController {
  private ignoring: boolean | null = null
  private forceCapture = false

  constructor(
    private readonly targets: HitTargets,
    private readonly setIgnore: (ignore: boolean) => void,
  ) {}

  /** 由渲染层在每次 mousemove 时调用 */
  update(x: number, y: number): void {
    const over = this.forceCapture || isPointerOver(x, y, this.targets)
    const ignoring = !over
    if (ignoring !== this.ignoring) {
      this.ignoring = ignoring
      this.setIgnore(ignoring)
    }
  }

  setForceCapture(on: boolean): void {
    this.forceCapture = on
    if (on && this.ignoring !== false) {
      this.ignoring = false
      this.setIgnore(false)
    }
  }
}
