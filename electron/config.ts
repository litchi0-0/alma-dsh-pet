// userData/config.json 的读写。缺失 / 损坏 → 回默认并重写；更新走"合并 → 校验 → 原子写入"。
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { mergeConfig } from '../shared/defaults'
import type { PetConfig } from '../shared/types'

export class ConfigStore {
  private readonly file: string
  private readonly log: (msg: string) => void
  private cfg: PetConfig

  constructor(file: string, log: (msg: string) => void = () => {}) {
    this.file = file
    this.log = log
    this.cfg = this.load()
  }

  get(): PetConfig {
    return this.cfg
  }

  /** 字段级合并；传进来的垃圾字段会被 mergeConfig 丢掉 */
  update(patch: Partial<PetConfig>): PetConfig {
    this.cfg = mergeConfig({ ...this.cfg, ...patch })
    this.write(this.cfg)
    return this.cfg
  }

  private load(): PetConfig {
    let raw: unknown = null
    let ok = false
    try {
      raw = JSON.parse(readFileSync(this.file, 'utf8'))
      ok = true
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      this.log(code === 'ENOENT' ? '配置文件不存在，写入默认配置' : `配置文件损坏（${(err as Error).message}），回默认并重写`)
    }
    const cfg = mergeConfig(raw)
    // 缺失 / 损坏 / 字段被归一化过 → 都重写成规范格式
    if (!ok || JSON.stringify(raw) !== JSON.stringify(cfg)) this.write(cfg)
    return cfg
  }

  private write(cfg: PetConfig): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', 'utf8')
      renameSync(tmp, this.file)
    } catch (err) {
      this.log(`写配置失败：${(err as Error).message}`)
    }
  }
}
