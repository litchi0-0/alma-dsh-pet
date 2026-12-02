#!/usr/bin/env node
// 开发启动：编译主进程 → 起 Vite → 起 Electron（渲染层热重载；改主进程需要重新跑本脚本）
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'vite'

const require = createRequire(import.meta.url)
const electronBin = require('electron')

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' })
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} 退出码 ${code}`))))
  })
}

async function main() {
  console.log('▶ 编译主进程…')
  await run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.node.json'])

  console.log('▶ 起 Vite…')
  const server = await createServer({ server: { port: 5173, strictPort: true } })
  await server.listen()
  const url = server.resolvedUrls?.local?.[0] ?? 'http://localhost:5173/'
  console.log(`▶ Vite 就绪：${url}`)

  console.log('▶ 起 Electron…')
  const child = spawn(electronBin, ['.'], {
    stdio: 'inherit',
    env: { ...process.env, VITE_DEV_SERVER_URL: url },
  })
  const shutdown = async (code) => {
    await server.close()
    process.exit(code)
  }
  child.on('exit', (code) => void shutdown(code ?? 0))
  process.on('SIGINT', () => {
    child.kill()
    void shutdown(0)
  })
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
