#!/usr/bin/env node
// 按 assets/manifest.json 从 dsh-pet 仓库的 raw 直链拉素材到 assets/webm/，已存在且非空的跳过。
// 用法：node scripts/fetch-assets.mjs [--force]
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const force = process.argv.includes('--force')
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'assets/manifest.json'), 'utf8'))

const names = new Set()
const add = (c) => names.add(typeof c === 'string' ? c : c.name)
for (const key of ['idle', 'drag', 'clicks', 'impacts', 'random']) for (const c of manifest.animations[key]) add(c)
for (const c of manifest.animations.events.done) add(c)
for (const c of manifest.animations.events.workStatus ?? []) add(c)
for (const phase of ['start', 'loop', 'end']) for (const c of manifest.animations.sleep[phase]) add(c)

const { repo, ref, dir, trayIcon, clickSound } = manifest.source
const raw = (p) => `https://raw.githubusercontent.com/${repo}/${ref}/${p}`

const webmDir = join(root, 'assets/webm')
const soundDir = join(root, 'assets/sound')
mkdirSync(webmDir, { recursive: true })
mkdirSync(soundDir, { recursive: true })

const soundName = manifest.sound?.click ?? 'click-duck.wav'
const targets = [
  ...[...names].map((name) => ({ url: raw(`${dir}/${encodeURIComponent(name)}.webm`), dest: join(webmDir, `${name}.webm`) })),
  { url: raw(trayIcon), dest: join(root, 'assets/tray.png') },
  ...(clickSound ? [{ url: raw(clickSound), dest: join(soundDir, soundName) }] : []),
  { url: raw('LICENSE'), dest: join(webmDir, 'LICENSE-dsh-pet.txt') },
]

let ok = 0
let skipped = 0
let failed = 0
for (const t of targets) {
  const label = t.dest.slice(root.length + 1)
  if (!force && existsSync(t.dest) && statSync(t.dest).size > 0) {
    skipped++
    console.log(`跳过  ${label}`)
    continue
  }
  try {
    const res = await fetch(t.url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length === 0) throw new Error('空文件')
    writeFileSync(t.dest, buf)
    ok++
    console.log(`拉取  ${label}  ${(buf.length / 1024).toFixed(0)} KB`)
  } catch (err) {
    failed++
    console.error(`失败  ${label}  ${err.message}`)
  }
}

console.log(`\n完成：拉取 ${ok}，跳过 ${skipped}，失败 ${failed}（共 ${targets.length}）`)
if (failed > 0) process.exit(1)

// 应用图标：electron-builder 打 mac 包要 ≥512×512，logo 只有 256，用 sips 放大成 1024 顶着（想换就自己放一张 assets/icon.png）
const iconPath = join(root, 'assets/icon.png')
if (force || !existsSync(iconPath)) {
  try {
    await new Promise((resolve, reject) => {
      execFile('sips', ['-z', '1024', '1024', join(root, 'assets/tray.png'), '--out', iconPath], (err) => (err ? reject(err) : resolve()))
    })
    console.log(`生成  assets/icon.png（1024×1024，由 tray.png 放大）`)
  } catch (err) {
    console.error(`生成 icon.png 失败（macOS 自带 sips）：${err.message}`)
  }
}
