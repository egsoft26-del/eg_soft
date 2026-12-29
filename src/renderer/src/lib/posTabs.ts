// صلاحية كل تابة في نقاط البيع: الصالة والتيكاوي والدليفري والكل، كل واحدة لوحدها.
// الفحص مكتوب صريح عشان يبان في جرد الصلاحيات ويتفحص آليًا.
export type PosTabId = 'hall' | 'takeaway' | 'delivery' | 'all'

export const canUsePosTab = (canOpen: (permission: string) => boolean, tab: string): boolean => {
  if (tab === 'hall') return canOpen('pos.hall')
  if (tab === 'takeaway') return canOpen('pos.takeaway')
  if (tab === 'delivery') return canOpen('pos.delivery')
  return canOpen('pos.all')
}
