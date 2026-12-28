// تصفير بيانات المحل من جوه البرنامج (إعادة ضبط المصنع): كل الصفوف في كل جداول public
// بتتمسح، وما بيفضلش غير الجداول والعلاقات — ورخصة الجهاز، لأن مدة الترخيص مالهاش دعوة
// ببيانات المحل وماينفعش تتغير من غير ما صاحب المحل يعرف.
//
// بعد المسح، في نفس المعاملة، البرنامج بيعيد بناء المحل زي التنصيب الأول بالحرف:
//   03-data-inserts.sql  -> صف المطعم والفرع وإعدادات الحساب ومدير النظام
//   04-credentials.sql   -> باسورد مدير النظام الجديد (العلامة __OWNER_PASSWORD__)
// وبعدها backend.ts بيطبّق اسم المطعم والفرع والعملة من ملف التسطيب (نفس applyInstallerIdentity).
//
// المعاملة واحدة: لو أي خطوة فشلت، المسح والبناء بيرجعوا مع بعض ومفيش حالة في النص
// (قاعدة فاضية من غير مدير نظام كان مش هيعرف يدخلها).
//
// الملف ده مفيهوش أي حاجة من إلكترون: بيبني نص الـSQL وبيقرا نتيجته، فالاختبار بيشغله لوحده.

// الجدول الوحيد اللي صفوفه بتفضل: رخصة الجهاز (مدة الترخيص).
export const WIPE_KEEP_TABLES = ['app_licence'] as const

export type WipeReport = { ok: boolean; tables: number; rows: number; names: string[] }

export type FactoryResetSqlInput = { dataInsertsSql: string; credentialsSql: string }

const sqlArray = (names: readonly string[]) => 'array[' + names.map(name => "'" + name.replace(/'/g, "''") + "'").join(',') + ']::text[]'

// ملفات الترحيل فيها معاملاتها الخاصة (begin/commit)؛ بنشيلها وهي بتتحط جوه المعاملة الكبيرة
// بتاعتنا، وإلا كانت هتقفل المعاملة في نصها وتسيب القاعدة فاضية لو اللي بعدها فشل.
const withoutOwnTransaction = (text: string) => String(text || '')
  .split(/\r?\n/)
  .filter(line => !/^\s*(begin|commit)\s*;\s*$/i.test(line))
  .join('\n')

export function buildFactoryResetSql(input: FactoryResetSqlInput): string {
  return [
    'begin;',
    '',
    '-- فحص المفاتيح الأجنبية بيتوقف وقت المسح (نفس 06-demo-cleanup.sql)، وإلا ترتيب',
    '-- الجداول بيمنع مسح صف لسه حاجة بتشاور عليه.',
    'set local session_replication_role = replica;',
    '',
    'create temp table egsoft_wipe_report (table_name text, deleted bigint) on commit drop;',
    '',
    'do $wipe$',
    'declare',
    '  keep text[] := ' + sqlArray(WIPE_KEEP_TABLES) + ';',
    '  r record;',
    '  n bigint;',
    'begin',
    '  -- كل جدول في public بيتفرّغ بالكامل، ما عدا رخصة الجهاز.',
    "  for r in select tablename from pg_tables where schemaname = 'public' and not (tablename = any(keep)) order by tablename loop",
    "    execute format('delete from public.%I', r.tablename);",
    '    get diagnostics n = row_count;',
    '    insert into egsoft_wipe_report values (r.tablename, n);',
    '  end loop;',
    '',
    '  -- حسابات الدخول كمان: مفيش مستخدم ولا باسورد قديم بيفضل شغال.',
    '  delete from auth.users;',
    '  get diagnostics n = row_count;',
    "  insert into egsoft_wipe_report values ('auth.users', n);",
    '  delete from private.app_credentials;',
    '  get diagnostics n = row_count;',
    "  insert into egsoft_wipe_report values ('private.app_credentials', n);",
    'end',
    '$wipe$;',
    '',
    '-- ---------- نفس اللي التنصيب بيعمله: المطعم والفرع ومدير النظام ----------',
    withoutOwnTransaction(input.dataInsertsSql),
    '',
    withoutOwnTransaction(input.credentialsSql),
    '',
    'select json_build_object(',
    "  'ok', true,",
    "  'tables', (select count(*) from pg_temp.egsoft_wipe_report where deleted > 0),",
    "  'rows', (select coalesce(sum(deleted), 0) from pg_temp.egsoft_wipe_report),",
    "  'names', (select coalesce(json_agg(table_name order by table_name), '[]'::json) from pg_temp.egsoft_wipe_report where deleted > 0)",
    ')::text;',
    '',
    'commit;',
    ''
  ].join('\n')
}

// psql بيرجع سطور كتير (إشعارات، تحذيرات)؛ آخر سطر فيه الـJSON هو نتيجة التصفير.
export function parseWipeReport(output: string): WipeReport | null {
  const lines = String(output || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]
    if (!line.startsWith('{') || !line.endsWith('}')) continue
    try {
      const parsed = JSON.parse(line) as Partial<WipeReport>
      if (parsed && parsed.ok === true && typeof parsed.tables === 'number' && typeof parsed.rows === 'number') {
        return { ok: true, tables: parsed.tables, rows: parsed.rows, names: Array.isArray(parsed.names) ? parsed.names.map(String) : [] }
      }
    } catch {
      // سطر مش JSON: بنكمّل لسطر أعلى منه.
    }
  }
  return null
}

// الرسالة اللي بتظهر على الشاشة: عدد الجداول اللي اتفرّغت، والمحل اللي اتعمل من جديد.
export function wipeResultMessage(report: WipeReport, shop: { restaurantName: string; branchName: string; fromInstaller: boolean }): string {
  const tables = report.tables === 1 ? 'جدول واحد' : report.tables + ' جدول'
  const rows = report.rows === 1 ? 'صف واحد' : report.rows + ' صف'
  const rebuilt = 'اتعمل من جديد: المطعم «' + (shop.restaurantName || '—') + '» وفرعه «' + (shop.branchName || '—') + '»'
  const source = shop.fromInstaller
    ? rebuilt + ' من بيانات التسطيب.'
    : rebuilt + ' بالأسماء الافتراضية، لأن ملف التسطيب (installer-device.ini) مش موجود على الجهاز.'
  const cleared = report.tables
    ? 'اتفرّغت البيانات من ' + tables + ' (' + rows + ').'
    : 'الجداول كانت فاضية أصلاً.'
  return cleared + ' ' + source + ' رخصة الجهاز زي ما هي، وحساب مدير النظام بقى باسورد جديد تحت.'
}
