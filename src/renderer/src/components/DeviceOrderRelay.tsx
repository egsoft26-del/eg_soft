import { useEffect } from 'react'
import { isMainDevice } from '../lib/deviceRole'
import { startDecisionRelay } from '../lib/tableOrderInbox'
import { startMenuDecisionRelay } from '../lib/menuOrderInbox'

// قرارات طلبات الطاولات اللي اتاخدت على جهاز فرعي بتروح للوحة من هنا.
// الفرعي مالوش مفتاح رفع على اللوحة، فالرئيسي هو اللي بيوصّل القرار — وده بيشتغل
// من أي شاشة، مش من شاشة الكاشير بس، عشان القرار مايفضلش واقف لو الكاشير فتح شاشة تانية.
export default function DeviceOrderRelay() {
  useEffect(() => {
    if (!isMainDevice()) return
    const stopTable = startDecisionRelay()
    const stopMenu = startMenuDecisionRelay()
    return () => { stopTable(); stopMenu() }
  }, [])
  return null
}
