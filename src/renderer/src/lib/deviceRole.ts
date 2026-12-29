// دور الجهاز جاي من المثبّت (رئيسي/فرعي) وبيتقرا زي ما هو. مفيش شاشة في البرنامج بتغيّره.
// النسخة اللي بتشتغل من غير ملف مثبّت (تشغيل من الكود) بتتعامل كجهاز رئيسي زي باقي البرنامج.
export type DeviceRole = 'main' | 'sub'

export const readDeviceRole = (): DeviceRole => {
  if (typeof window === 'undefined') return 'main'
  const installed = window.egsoft?.installerDevice
  if (installed) return installed.role === 'sub' ? 'sub' : 'main'
  try { return window.localStorage.getItem('egsoft.device.role') === 'client' ? 'sub' : 'main' } catch { return 'main' }
}

export const isMainDevice = () => readDeviceRole() === 'main'
