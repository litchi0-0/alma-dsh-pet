// 渲染层入口：装配各模块、接 IPC 事件。
import './style.css'
import { videoSizeFor } from '../shared/defaults'
import { allClipNames } from '../shared/manifest'
import { AssetStore } from './assets'
import { BubbleHost } from './bubble'
import { ClipPlayer } from './clips'
import { Feedback } from './feedback'
import { PetController } from './state'

const log = (msg: string) => console.log(`[alma-dsh-pet] ${msg}`)

async function main(): Promise<void> {
  const [manifest, config] = await Promise.all([window.pet.getManifest(), window.pet.getConfig()])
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

  // 素材先全部读进内存做成 blob，之后换片只剩解码时间
  const assets = new AssetStore(window.pet)
  const names = allClipNames(manifest)
  const t0 = performance.now()
  await assets.preloadAll(names)
  log(`素材预载 ${names.length} 片，${Math.round(performance.now() - t0)}ms`)
  // 音效也提前热一下，第一次点击才有声
  void assets.url('sound', manifest.sound.click)

  const player = new ClipPlayer(videoA, videoB, assets)
  const bubbles = new BubbleHost(bubblesEl, manifest.bubble.maxVisible, manifest.bubble.durationMs)
  const feedback = new Feedback(petBox, {
    soundUrl: () => assets.url('sound', manifest.sound.click),
    volume: manifest.sound.clickVolume,
    throttleMs: manifest.sound.clickThrottleMs,
    enabled: config.clickSound,
  })
  const ctrl = new PetController({
    api: window.pet,
    manifest,
    petBox,
    player,
    bubbles,
    feedback,
    initialMood: config.lastMood,
    idleLines: config.idleLines,
    log,
  })

  player.onEnded = (name) => ctrl.onClipEnded(name)
  player.onNearlyEnded = () => ctrl.onNearlyEnded()
  player.onError = (name) => ctrl.onClipError(name)
  player.startDiagnostics()
  window.pet.onEvent((e) => ctrl.onAlmaEvent(e))
  window.pet.onMenu((m) => ctrl.onMenu(m))

  log(`启动：mood=${config.lastMood} petHeight=${config.petHeight}`)
  await ctrl.start()
}

main().catch((err) => {
  console.error('[alma-dsh-pet] 渲染层启动失败：', err)
})
