// 所有 alma 调用的唯一出口：execFile 跑 alma CLI，带超时；失败 / 非零退出一律 reject。
// run-status 没有非阻塞的 CLI 命令（`alma thread wait` 会卡住），直接走本地 HTTP。
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AlmaBridge } from '../shared/types'
import { AlmaOfflineError } from '../src/alma/watcher'

/** 找不到二进制时，这么久之后再重新找一次（status 轮询恰好 30s） */
export const RESOLVE_RETRY_MS = 30_000
const FALLBACK_SHELL_TIMEOUT_MS = 4_000

export interface ResolveOptions {
  /** config.json 里的 almaBin */
  configured?: string | null
  /** 环境变量 ALMA_BIN */
  env?: string | undefined
}

/**
 * GUI 启动的 Electron 拿到的 PATH 很短，which alma 常常找不到，所以按顺序：
 * 配置 almaBin → 环境变量 ALMA_BIN → ~/.local/bin/alma → /usr/local/bin/alma → /opt/homebrew/bin/alma → zsh -lc 'command -v alma'
 */
export async function resolveAlmaBin(opts: ResolveOptions = {}): Promise<string | null> {
  const explicit = [opts.configured?.trim(), opts.env?.trim()].filter((s): s is string => !!s)
  for (const p of explicit) {
    if (existsSync(p)) return p
  }
  // ~/.local/bin/alma 是 Alma 安装时放的稳定包装脚本（指向 Alma.app 内置的 bun + cli）
  const candidates = [join(homedir(), '.local', 'bin', 'alma'), '/usr/local/bin/alma', '/opt/homebrew/bin/alma']
  for (const p of candidates) if (existsSync(p)) return p

  return await new Promise((resolve) => {
    execFile(
      'zsh',
      ['-lc', 'command -v alma'],
      { timeout: FALLBACK_SHELL_TIMEOUT_MS, encoding: 'utf8' },
      (err, stdout) => {
        const found = stdout.trim().split(/\r?\n/)[0] ?? ''
        resolve(!err && found.startsWith('/') && existsSync(found) ? found : null)
      },
    )
  })
}

/** 每个命令的超时（ms），对齐 spec §4 */
const TIMEOUTS = {
  emotion: 2_000,
  threads: 3_000,
  fatigue: 2_000,
  status: 2_000,
  sleep: 2_000,
  wake: 2_000,
  runStatus: 2_000,
} as const

/** 和 alma CLI 同一套默认值：ALMA_API_URL 环境变量，否则 localhost:23001；之后会被 `alma status` 输出里的地址覆盖 */
const DEFAULT_BASE_URL = process.env.ALMA_API_URL || 'http://localhost:23001'

export class CliAlmaBridge implements AlmaBridge {
  private readonly configured: string | null
  private readonly log: (msg: string) => void
  private bin: string | null = null
  private nextResolveAt = 0
  private baseUrl = DEFAULT_BASE_URL

  constructor(configured: string | null, log: (msg: string) => void = () => {}) {
    this.configured = configured
    this.log = log
  }

  /** 当前解析到的二进制；没找到返回 null */
  get resolvedBin(): string | null {
    return this.bin
  }

  private async ensureBin(): Promise<string> {
    if (this.bin && existsSync(this.bin)) return this.bin
    if (Date.now() < this.nextResolveAt) throw new AlmaOfflineError('alma 二进制未找到，等待重试')
    const found = await resolveAlmaBin({ configured: this.configured, env: process.env.ALMA_BIN })
    if (!found) {
      this.nextResolveAt = Date.now() + RESOLVE_RETRY_MS
      this.log('没找到 alma 二进制，30s 后再找')
      throw new AlmaOfflineError('alma 二进制未找到')
    }
    this.bin = found
    this.log(`alma 二进制：${found}`)
    return found
  }

  private async run(args: string[], timeoutMs: number): Promise<string> {
    const bin = await this.ensureBin()
    return new Promise<string>((resolve, reject) => {
      execFile(
        bin,
        args,
        { timeout: timeoutMs, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: process.env },
        (err, stdout, stderr) => {
          if (err) {
            const detail = stderr.trim() || err.message
            reject(new Error(`alma ${args.join(' ')} 失败：${detail}`))
            return
          }
          resolve(stdout)
        },
      )
    })
  }

  emotion(): Promise<string> {
    return this.run(['emotion', 'get'], TIMEOUTS.emotion)
  }
  threads(): Promise<string> {
    return this.run(['threads', '--all', '--json'], TIMEOUTS.threads)
  }
  fatigue(): Promise<string> {
    return this.run(['fatigue'], TIMEOUTS.fatigue)
  }
  async status(): Promise<string> {
    const out = await this.run(['status'], TIMEOUTS.status)
    // "✅ Alma is running at http://localhost:23001" → 记下地址给 run-status 用
    const m = /https?:\/\/[^\s]+/.exec(out)
    if (m) this.baseUrl = m[0].replace(/\/+$/, '')
    return out
  }
  sleep(): Promise<string> {
    return this.run(['sleep'], TIMEOUTS.sleep)
  }
  wake(): Promise<string> {
    return this.run(['wake'], TIMEOUTS.wake)
  }
  /** GET /api/threads/:id/run-status，走本地 HTTP；非 2xx / 超时 reject */
  async runStatus(threadId: string): Promise<string> {
    const url = `${this.baseUrl}/api/threads/${encodeURIComponent(threadId)}/run-status`
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUTS.runStatus) })
    if (!res.ok) throw new Error(`run-status ${threadId} HTTP ${res.status}`)
    return await res.text()
  }
}
