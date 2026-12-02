// 默认配置、配置合并、窗口几何。纯函数，进 vitest。
import type { Corner, Mood, PetConfig } from './types'
import { MOODS } from './types'

export const DEFAULT_PET_HEIGHT = 260
export const VIDEO_ASPECT = 16 / 9

export const DEFAULT_DEEP_LINKS = {
  thread: 'alma://thread/{id}',
  newThread: 'alma://thread/new',
}

export const DEFAULT_IDLE_LINES: readonly string[] = [
  '在呢在呢~',
  '戳我干嘛呀',
  '今天也要加油哦',
  '有点无聊……摸会儿鱼',
  '桌面真安静呀',
  '我可是住在这儿的',
  '嘘，我在想事情',
  '要看 Alma 的话右键我~',
]

export const DEFAULT_CONFIG: PetConfig = {
  position: null,
  petHeight: DEFAULT_PET_HEIGHT,
  alwaysOnTop: true,
  launchAtLogin: false,
  deepLinks: { ...DEFAULT_DEEP_LINKS },
  idleLines: [...DEFAULT_IDLE_LINES],
  lastMood: 'unknown',
  almaBin: null,
  clickSound: true,
}

const PET_HEIGHT_MIN = 80
const PET_HEIGHT_MAX = 1200

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function finiteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function nonEmptyString(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v : null
}

function normalizeMood(v: unknown): Mood {
  return typeof v === 'string' && (MOODS as readonly string[]).includes(v) ? (v as Mood) : 'unknown'
}

function normalizePosition(v: unknown): PetConfig['position'] {
  if (!isObj(v)) return null
  const x = finiteNumber(v.x)
  const y = finiteNumber(v.y)
  if (x === null || y === null) return null
  return { x: Math.round(x), y: Math.round(y) }
}

function normalizeIdleLines(v: unknown): string[] {
  if (!Array.isArray(v)) return [...DEFAULT_IDLE_LINES]
  const lines = v.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter((s) => s.length > 0)
  return lines.length > 0 ? Array.from(new Set(lines)) : [...DEFAULT_IDLE_LINES]
}

/**
 * 把任意输入（通常是从 config.json 读出来的东西）合并成一份完整的 PetConfig。
 * 规则：字段级合并 —— 能认的字段保留，认不出的字段丢掉，缺失 / 非法的字段回默认。
 */
export function mergeConfig(input: unknown): PetConfig {
  if (!isObj(input)) return structuredClone(DEFAULT_CONFIG)
  const out = structuredClone(DEFAULT_CONFIG)

  const petHeight = finiteNumber(input.petHeight)
  if (petHeight !== null && petHeight >= PET_HEIGHT_MIN && petHeight <= PET_HEIGHT_MAX) {
    out.petHeight = Math.round(petHeight)
  }
  if (typeof input.alwaysOnTop === 'boolean') out.alwaysOnTop = input.alwaysOnTop
  if (typeof input.launchAtLogin === 'boolean') out.launchAtLogin = input.launchAtLogin
  if (typeof input.clickSound === 'boolean') out.clickSound = input.clickSound

  if (isObj(input.deepLinks)) {
    const thread = nonEmptyString(input.deepLinks.thread)
    const newThread = nonEmptyString(input.deepLinks.newThread)
    if (thread) out.deepLinks.thread = thread
    if (newThread) out.deepLinks.newThread = newThread
  }

  out.position = normalizePosition(input.position)
  out.idleLines = normalizeIdleLines(input.idleLines)
  out.lastMood = normalizeMood(input.lastMood)
  out.almaBin = nonEmptyString(input.almaBin)

  return out
}

/** 视频区尺寸：高度 × 16/9 得宽度，取整 */
export function videoSizeFor(petHeight: number): { width: number; height: number } {
  return { width: Math.round(petHeight * VIDEO_ASPECT), height: Math.round(petHeight) }
}

/** 窗口尺寸：视频 + 左右边距 + 顶部气泡区 + 底部留白 */
export function windowSizeFor(
  petHeight: number,
  win: { bubbleAreaHeight: number; bottomMargin: number; marginX: number },
): { width: number; height: number } {
  const v = videoSizeFor(petHeight)
  return {
    width: v.width + win.marginX * 2,
    height: v.height + win.bubbleAreaHeight + win.bottomMargin,
  }
}

/** 按角落 + 边距算出窗口左上角，并保证完整落在 workArea 内 */
export function positionForCorner(
  corner: Corner,
  winW: number,
  winH: number,
  marginX: number,
  marginY: number,
  area: { x: number; y: number; width: number; height: number },
): { x: number; y: number } {
  const right = area.x + area.width - winW - marginX
  const bottom = area.y + area.height - winH - marginY
  const x = corner === 'top-left' || corner === 'bottom-left' ? area.x + marginX : right
  const y = corner === 'top-left' || corner === 'top-right' ? area.y + marginY : bottom
  return {
    x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - winW))),
    y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - winH))),
  }
}

/** 窗口矩形和 workArea 至少要有一块可见交集（≥ minSize），否则算"跑到屏幕外了" */
export function isVisibleIn(
  pos: { x: number; y: number },
  winW: number,
  winH: number,
  area: { x: number; y: number; width: number; height: number },
  minSize = 40,
): boolean {
  const ix = Math.min(pos.x + winW, area.x + area.width) - Math.max(pos.x, area.x)
  const iy = Math.min(pos.y + winH, area.y + area.height) - Math.max(pos.y, area.y)
  return ix >= Math.min(minSize, winW) && iy >= Math.min(minSize, winH)
}
