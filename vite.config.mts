import { defineConfig } from 'vitest/config'

// 渲染层由 Vite 打包到 dist/。素材不进 publicDir：主进程从 assets/ 读字节经 IPC 给渲染层做 blob URL，
// 这样 file:// 下也能秒切，也不用把 webm 复制一份进 dist/。
export default defineConfig({
  base: './',
  publicDir: false,
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome120',
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
})
