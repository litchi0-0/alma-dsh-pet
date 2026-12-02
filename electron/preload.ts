// contextBridge → window.pet。渲染层只能通过这里跟主进程说话。
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AlmaEvent, MenuAction, PetApi } from '../shared/types'

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: PetApi = {
  getConfig: () => ipcRenderer.invoke('pet:get-config'),
  getManifest: () => ipcRenderer.invoke('pet:get-manifest'),
  getBounds: () => ipcRenderer.invoke('pet:get-bounds'),
  getDisplayArea: () => ipcRenderer.invoke('pet:get-display-area'),
  setPosition: (pos) => ipcRenderer.send('pet:set-position', pos),
  persistPosition: () => ipcRenderer.send('pet:persist-position'),
  setIgnoreMouse: (ignore) => ipcRenderer.send('pet:set-ignore', ignore),
  openThread: (id) => ipcRenderer.send('pet:open-thread', id),
  openAlma: () => ipcRenderer.send('pet:open-alma'),
  contextMenu: (opts) => ipcRenderer.send('pet:context-menu', opts),
  almaSleep: () => ipcRenderer.send('pet:alma-sleep'),
  almaWake: () => ipcRenderer.send('pet:alma-wake'),
  readAsset: (kind, name) => ipcRenderer.invoke('pet:read-asset', kind, name),
  onEvent: (cb) => subscribe<AlmaEvent>('pet:event', cb),
  onMenu: (cb) => subscribe<MenuAction>('pet:menu', cb),
}

contextBridge.exposeInMainWorld('pet', api)
