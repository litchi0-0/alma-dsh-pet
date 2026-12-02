import { defineConfig } from 'vitest/config'

// 渲染层由 Vite 打包到 dist/；assets/ 作为 publicDir，整个目录原样复制进 dist/
// （dist/webm/*.webm、dist/manifest.json、dist/tray.png），Electron 用 file:// 相对路径加载。
export default defineConfig({
  base: './',
  publicDir: 'assets',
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
