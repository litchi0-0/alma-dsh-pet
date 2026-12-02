// 素材字节 → blob URL。主进程读 assets/ 下的文件经 IPC 给过来，video / audio 直接吃 blob：
// 切片不用再走 file:// 读盘，点击响应快得多；也顺带绕开 Vite publicDir 的一堆限制。
import type { PetApi } from '../shared/types'

export type AssetKind = 'webm' | 'sound'

const MIME: Record<AssetKind, string> = { webm: 'video/webm', sound: 'audio/wav' }

export class AssetStore {
  private readonly api: PetApi
  private readonly cache = new Map<string, Promise<string | null>>()
  private readonly failed = new Set<string>()

  constructor(api: PetApi) {
    this.api = api
  }

  /** 拿 blob URL；读不到返回 null 且之后不再重试 */
  url(kind: AssetKind, name: string): Promise<string | null> {
    const key = `${kind}:${name}`
    const cached = this.cache.get(key)
    if (cached) return cached
    const p = (async () => {
      if (this.failed.has(key)) return null
      try {
        const buf = await this.api.readAsset(kind, name)
        return URL.createObjectURL(new Blob([buf], { type: MIME[kind] }))
      } catch (err) {
        console.warn(`[alma-dsh-pet] 素材读取失败 ${key}：${(err as Error).message}`)
        this.failed.add(key)
        return null
      }
    })()
    this.cache.set(key, p)
    return p
  }

  isFailed(kind: AssetKind, name: string): boolean {
    return this.failed.has(`${kind}:${name}`)
  }

  /** 启动时把所有片都读进来（8MB 左右，几十毫秒） */
  async preloadAll(names: readonly string[]): Promise<void> {
    await Promise.all(names.map((n) => this.url('webm', n)))
  }
}
