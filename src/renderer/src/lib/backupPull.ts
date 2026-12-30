// نسخة قاعدة البيانات على الجهاز الفرعي: القاعدة على الرئيسي، والنسخة بتتاخد
// هناك. الفرعي بينزّل أحدث نسخة من بوابة الرئيسي على قرصه، فيبقى عنده نسخة حتى
// لو الرئيسي باظ. لو الرئيسي مش سامع، بنسيب اللي معانا ونجرّب تاني بعدين - من
// غير أي رسالة للمستخدم.
import { mainGatewayUrl } from './branchSync'
import { isMainDevice } from './deviceRole'

type RemoteBackup = { name: string; size: number; at: string }

const fetchList = async (base: string): Promise<RemoteBackup[]> => {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(base + '/gateway/backups', { signal: controller.signal })
    if (!response.ok) return []
    const body = await response.json() as RemoteBackup[]
    return Array.isArray(body) ? body.filter(row => row && typeof row.name === 'string') : []
  } catch { return [] } finally { window.clearTimeout(timer) }
}

export const syncBackupFromMain = async (): Promise<'main' | 'copied' | 'uptodate' | 'offline' | 'failed'> => {
  if (isMainDevice()) return 'main'
  const bridge = (window as unknown as { egsoft?: { backupStatus?: () => Promise<{ lastBackupAt: string }>; saveRemoteBackup?: (name: string, bytes: Uint8Array) => Promise<{ ok: boolean }> } }).egsoft
  if (!bridge?.saveRemoteBackup) return 'failed'
  const base = mainGatewayUrl()
  if (!base) return 'offline'
  const list = await fetchList(base)
  if (!list.length) return 'offline'
  const newest = list[0]
  let localAt = ''
  try { localAt = String((await bridge.backupStatus?.())?.lastBackupAt || '') } catch { /* مش مشكلة */ }
  if (localAt && Date.parse(localAt) >= Date.parse(newest.at)) return 'uptodate'
  try {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 120000)
    const response = await fetch(base + '/gateway/backups/' + encodeURIComponent(newest.name), { signal: controller.signal })
    window.clearTimeout(timer)
    if (!response.ok) return 'failed'
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length < 1024) return 'failed'
    const saved = await bridge.saveRemoteBackup(newest.name, bytes)
    return saved?.ok ? 'copied' : 'failed'
  } catch { return 'offline' }
}
