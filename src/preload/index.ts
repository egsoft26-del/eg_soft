import { contextBridge } from 'electron'

contextBridge.exposeInMainWorld('egsoft', {
  platform: process.platform,
  appName: 'EGSOFT'
})

export type EgsoftBridge = {
  platform: NodeJS.Platform
  appName: string
}