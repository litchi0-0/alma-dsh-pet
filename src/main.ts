// 渲染层入口：装配各模块、接 IPC 事件。
import './style.css'
import manifestJson from '../assets/manifest.json'
import { videoSizeFor } from '../shared/defaults'
import { parseManifest } from '../shared/manifest'
import { BubbleHost } from './bubble'
import { ClipPlayer } from './clips'
import { PetController } from './state'

async function main(): Promise<void> {
  const manifest = parseManifest(manifestJson)
  const config = await window.pet.getConfig()
  const video = videoSizeFor(config.petHeight)

  const root = document.documentElement
  root.style.setProperty('--pet-w', `${video.width}px`)
  root.style.setProperty('--pet-h', `${video.height}px`)
  root.style.setProperty('--bubble-h', `${manifest.window.bubbleAreaHeight}px`)
  root.style.setProperty('--bottom', `${manifest.window.bottomMargin}px`)
  root.style.setProperty('--margin-x', `${manifest.window.marginX}px`)

  const petBox = document.getElementById('pet-box')
  const videoA = document.getElementById('video-a')
  const videoB = document.getElementById('video-b')
  const bubblesEl = document.getElementById('bubbles')
  if (!petBox || !(videoA instanceof HTMLVideoElement) || !(videoB instanceof HTMLVideoElement) || !bubblesEl) {
    throw new Error('index.html 结构不对')
  }

  const player = new ClipPlayer(videoA, videoB)
  const bubbles = new BubbleHost(bubblesEl, manifest.bubble.maxVisible, manifest.bubble.durationMs)
  const log = (msg: string) => console.log(`[alma-dsh-pet] ${msg}`)
  const ctrl = new PetController({
    api: window.pet,
    manifest,
    petBox,
    player,
    bubbles,
    initialMood: config.lastMood,
    idleLines: config.idleLines,
    log,
  })

  player.onEnded = (name) => ctrl.onClipEnded(name)
  player.onNearlyEnded = () => ctrl.onNearlyEnded()
  player.onError = (name) => ctrl.onClipError(name)
  window.pet.onEvent((e) => ctrl.onAlmaEvent(e))
  window.pet.onMenu((m) => ctrl.onMenu(m))

  log(`启动：mood=${config.lastMood} petHeight=${config.petHeight}`)
  await ctrl.start()
}

main().catch((err) => {
  console.error('[alma-dsh-pet] 渲染层启动失败：', err)
})
