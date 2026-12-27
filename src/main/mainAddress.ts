import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  lanAddresses,
  machineName,
  preferredLanAddress,
  probeGateway,
  scanForGateway,
  stripTrailingSlash,
  urlForHost,
  type LanAddress
} from './netAddress'
import { GATEWAY_PORT } from './gateway-daemon'
import type { InstallerDevice } from './installerDevice'

// عنوان الجهاز الرئيسي:
// - الرئيسي بينشر عنوانه الحالي (اسمه على الشبكة + عنوانه الرقمي) في ملف، وبيحدّثه لما العنوان يتغيّر.
// - الفرعي بيدوّر عليه بالاسم الأول، وبعدها بالعنوان اللي في كود الاتصال، وبعدها بيدوّر في الشبكة.
// كود الاتصال بقى بيشيل اسم الجهاز، فالـDHCP لما يغيّر العنوان الرقمي الفرع بيفضل واصل.

export type PublishedAddress = {
  shopId: string
  hostname: string
  url: string
  fallbackUrl: string
  addresses: LanAddress[]
  port: number
  updatedAt: string
}

const addressPath = () => join(app.getPath('userData'), 'main-address.json')
const resolvedPath = () => join(app.getPath('userData'), 'server-address.json')

const readJson = <T>(file: string): T | null => {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as T : null } catch { return null }
}

// العنوان اللي بيتنشر: الاسم هو الأساس (مش بيتغيّر)، والعنوان الرقمي احتياطي لو الشبكة مابتترجمش الأسماء.
export const currentAddress = (shopId: string): PublishedAddress => {
  const host = machineName()
  const ip = preferredLanAddress()
  return {
    shopId,
    hostname: host,
    url: host ? urlForHost(host, GATEWAY_PORT) : '',
    fallbackUrl: ip ? urlForHost(ip, GATEWAY_PORT) : '',
    addresses: lanAddresses(),
    port: GATEWAY_PORT,
    updatedAt: new Date().toISOString()
  }
}

// بيتنادى عند التشغيل وكل ما عناوين الشبكة تتغيّر. بيرجع true لو العنوان اتغيّر فعلاً.
export const publishAddress = (shopId: string): { changed: boolean; address: PublishedAddress } => {
  const next = currentAddress(shopId)
  const previous = readJson<PublishedAddress>(addressPath())
  const same = previous
    && previous.shopId === next.shopId
    && previous.url === next.url
    && previous.fallbackUrl === next.fallbackUrl
    && JSON.stringify(previous.addresses) === JSON.stringify(next.addresses)
  if (same) return { changed: false, address: previous as PublishedAddress }
  try { writeFileSync(addressPath(), JSON.stringify(next, null, 2)) } catch { /* الملف للعرض بس */ }
  return { changed: true, address: next }
}

export const readPublishedAddress = (): PublishedAddress | null => readJson<PublishedAddress>(addressPath())

export type CachedServer = { url: string; key: string; shopId: string; source: string; updatedAt: string }

export const readCachedServer = (): CachedServer | null => readJson<CachedServer>(resolvedPath())

const saveCachedServer = (value: CachedServer) => {
  try { writeFileSync(resolvedPath(), JSON.stringify(value, null, 2)) } catch { /* بنكمل بالعنوان اللي في الكود */ }
}

export type ResolvedMain = {
  ok: boolean
  url: string
  key: string
  shopId: string
  // إزاي وصلنا للعنوان: كاش من مرة سابقة، الكود، احتياطي الكود، أو مسح الشبكة.
  source: 'cache' | 'code' | 'fallback' | 'scan' | 'none'
  detail: string
}

// ترتيب المحاولات مقصود: العنوان اللي اشتغل آخر مرة الأول (أسرع)، وبعده اسم الجهاز
// (الأثبت لو الـDHCP غيّر العنوان)، وبعده العنوان الرقمي اللي في الكود، وأخيراً مسح الشبكة.
export const resolveMainAddress = async (
  device: InstallerDevice | null,
  options: { timeoutMs?: number; allowScan?: boolean } = {}
): Promise<ResolvedMain> => {
  const timeoutMs = options.timeoutMs ?? 3500
  const cached = readCachedServer()
  const key = String(device?.key || cached?.key || '')
  const shopId = String(device?.shopId || cached?.shopId || '')
  const tries: { url: string; source: ResolvedMain['source'] }[] = []
  const push = (url: string, source: ResolvedMain['source']) => {
    const clean = stripTrailingSlash(url || '')
    if (clean && !tries.some(entry => entry.url === clean)) tries.push({ url: clean, source })
  }
  push(cached?.url || '', 'cache')
  push(device?.url || '', 'code')
  push(device?.fallbackUrl || '', 'fallback')

  const lines: string[] = []
  for (const attempt of tries) {
    const probe = await probeGateway(attempt.url, { apikey: key, timeoutMs })
    lines.push(attempt.url + ' -> ' + (probe.reachable ? 'ok' : (probe.error || 'no answer')))
    if (!probe.reachable) continue
    if (shopId && probe.shopId && probe.shopId !== shopId) {
      lines.push('shop mismatch: ' + probe.shopId)
      continue
    }
    saveCachedServer({ url: attempt.url, key, shopId: probe.shopId || shopId, source: attempt.source, updatedAt: new Date().toISOString() })
    return { ok: true, url: attempt.url, key, shopId: probe.shopId || shopId, source: attempt.source, detail: lines.join('\n') }
  }

  if (options.allowScan !== false) {
    const found = await scanForGateway({ shopId, port: GATEWAY_PORT })
    lines.push('scan -> ' + (found || 'nothing found'))
    if (found) {
      saveCachedServer({ url: found, key, shopId, source: 'scan', updatedAt: new Date().toISOString() })
      return { ok: true, url: found, key, shopId, source: 'scan', detail: lines.join('\n') }
    }
  }

  return { ok: false, url: '', key, shopId, source: 'none', detail: lines.join('\n') }
}
