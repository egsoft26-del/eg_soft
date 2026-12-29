import { useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { isMainDevice } from '../lib/deviceRole'
import { recalcWifiLinesForOrder } from '../lib/wifiSlices'

// سطور الواي فاي بتتحسب من الدقايق المستخدمة، فمحتاجة تتحدّث وهي شغالة.
// الحساب بيتم على الجهاز الرئيسي بس، عشان كل الأجهزة تشوف نفس السطور ونفس الأرقام،
// والقراءة اللي بتحصل وقت العرض والطباعة هي اللي بتضمن إن الرقم محدّث دايمًا.
const TICK_MS = 20000

export default function WifiSliceTicker() {
  useEffect(() => {
    if (!isMainDevice() || !supabase) return
    const db = supabase
    let alive = true
    let running = false
    const tick = async () => {
      if (!alive || running) return
      running = true
      try {
        const sessions = await db.from('wifi_sessions')
          .select('id,order_id,table_id,started_at,ended_at,status,billing_scope,device_count,price_snapshot')
          .eq('status', 'running')
        if (sessions.error || !sessions.data?.length) return
        for (const session of sessions.data as { order_id: string | null }[]) {
          if (!alive) return
          if (!session.order_id) continue
          await recalcWifiLinesForOrder(db, session.order_id)
        }
      } catch {
        // الشبكة أو القاعدة ممكن تغيب لحظة؛ المحاولة اللي بعدها بتلحق الحساب.
      } finally {
        running = false
      }
    }
    void tick()
    const timer = window.setInterval(() => { void tick() }, TICK_MS)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])
  return null
}
