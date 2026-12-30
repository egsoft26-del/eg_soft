// اسم الكاشير اللي سجّل الفاتورة = اسم حساب البرنامج اللي كان داخل على الجهاز وقت
// إنشاء الأوردر (orders.created_by_user_id)، مش اسم الجهاز ولا حساب ويندوز.
//
// القراءة المباشرة من app_users محتاجة صلاحية users.view، فالكاشير اللي مش معاه
// الصلاحية دي مايشوفش غير اسمه هو. عشان كده بنجرّب الأول دالة order_cashier_names
// (بترجع الأسماء بس) وبنرجع لقراءة app_users لو الدالة لسه مش موجودة على السيرفر.
type CashierDb = {
  rpc?: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  from: (table: string) => { select: (columns: string) => PromiseLike<{ data: unknown; error: unknown }> }
}

export async function loadCashierNames(db: CashierDb | null | undefined): Promise<Record<string, string>> {
  const map: Record<string, string> = {}
  if (!db) return map
  if (typeof db.rpc === 'function') {
    const viaRpc = await db.rpc('order_cashier_names')
    if (!viaRpc.error) {
      for (const row of (viaRpc.data || []) as { user_id: string | null; cashier_name: string | null }[]) {
        const id = String(row.user_id || '')
        if (id) map[id] = String(row.cashier_name || '')
      }
      if (Object.keys(map).length) return map
    }
  }
  const result = await db.from('app_users').select('id,display_name,username')
  if (result.error) return map
  for (const row of (result.data || []) as { id: string; display_name: string | null; username: string | null }[]) {
    map[String(row.id)] = String(row.display_name || row.username || '')
  }
  return map
}
