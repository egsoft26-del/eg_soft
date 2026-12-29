import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Copy, Inbox, RefreshCw } from 'lucide-react'
import {
  COMPLAINTS_REFRESH_EVENT,
  fetchComplaints,
  markComplaintRead,
  ratingLabel,
  reasonLabel,
  type Complaint,
} from '../lib/complaints'
import { readSyncConfig } from '../lib/branchSync'

// الشكاوى بتتقرا كل دقيقة وهي الشاشة مفتوحة، عشان اللي بيوصل جديد يبان لوحده.
const POLL_MS = 60 * 1000

const whenLabel = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('ar-EG', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })
}

/**
 * شكاوى العملاء في تطبيق الكاشير.
 * الشكوى بتتعامل زي رسالة: اللي لسه ما اتقريتش بتبان بخط عريض وشريط جانبي وعلامة «جديدة»،
 * وأول ما تتفتح بتتحول لمقروءة وترجع شكل عادي، عشان صاحب المحل يعرف يفرّق بسرعة.
 */
export default function ComplaintsPage({ onBack, canOpen }: { onBack: () => void; canOpen?: (permission: string) => boolean }) {
  const canManage = canOpen ? canOpen('complaints.manage') : false
  const [rows, setRows] = useState<Complaint[]>([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [onlyUnread, setOnlyUnread] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [copied, setCopied] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const complaintUrl = useMemo(() => readSyncConfig().complaintUrl, [])

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true)
    const result = await fetchComplaints()
    setRows(result.rows)
    setUnread(result.unread)
    setMessage(result.ok ? '' : result.message)
    setLoading(false)
    setRefreshing(false)
  }, [])

  useEffect(() => {
    void load(true)
    const timer = window.setInterval(() => void load(true), POLL_MS)
    const onRefresh = () => void load(true)
    window.addEventListener(COMPLAINTS_REFRESH_EVENT, onRefresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener(COMPLAINTS_REFRESH_EVENT, onRefresh)
    }
  }, [load])

  // أول شكوى غير مقروءة بتتفتح لوحدها، عشان اللي داخل يشوف اللي محتاج رد.
  useEffect(() => {
    if (selectedId || !rows.length) return
    const firstUnread = rows.find((row) => !row.read_at)
    setSelectedId((firstUnread ?? rows[0]).id)
  }, [rows, selectedId])

  const visible = onlyUnread ? rows.filter((row) => !row.read_at) : rows
  const selected = rows.find((row) => row.id === selectedId) || null

  const open = async (row: Complaint) => {
    setSelectedId(row.id)
    if (row.read_at) return
    // بنعلّمها مقروءة على طول في الشاشة، وبنبعت للوحة؛ لو النداء فشل الشكوى بترجع
    // غير مقروءة في السؤال الجاي، فمفيش ادعاء إنها اتقريت وهي ما اتقريتش.
    setRows((current) => current.map((item) => (item.id === row.id ? { ...item, read_at: new Date().toISOString() } : item)))
    setUnread((current) => Math.max(0, current - 1))
    await markComplaintRead(row.id)
  }

  const copyLink = async () => {
    if (!complaintUrl) return
    try {
      await navigator.clipboard.writeText(complaintUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setMessage('النسخ مش متاح. اختار الرابط وانسخه بإيدك.')
    }
  }

  return (
    <div className="complaints-page" dir="rtl">
      <header className="complaints-head">
        <button type="button" className="complaints-back" onClick={onBack}>
          <ArrowRight size={16} /> رجوع
        </button>
        <div className="complaints-title">
          <h2>
            شكاوى العملاء
            {unread ? <span className="complaints-badge">{unread} جديدة</span> : null}
          </h2>
          <small>الشكاوى اللي العملاء بيبعتها من الكود اللي على الفاتورة.</small>
        </div>
        <button type="button" className="complaints-refresh" onClick={() => void load()} disabled={refreshing}>
          <RefreshCw size={15} className={refreshing ? 'spin' : ''} /> تحديث
        </button>
      </header>

      <section className="complaints-link">
        <div>
          <b>رابط صفحة الشكوى</b>
          <small>
            {complaintUrl
              ? 'ده اللي مطبوع في كود QR على الفاتورة. العميل بيفتحه من موبايله ويبعت الشكوى على طول.'
              : 'لسه ما وصلش من موقع المالك. بيتجاب لوحده أول ما الفرع يرفع، والفاتورة بتطبع من غير كود لحدها.'}
          </small>
        </div>
        {complaintUrl ? (
          <div className="complaints-link-row">
            <code dir="ltr">{complaintUrl}</code>
            <button type="button" onClick={() => void copyLink()}>
              <Copy size={14} /> {copied ? 'اتنسخ' : 'انسخ'}
            </button>
          </div>
        ) : null}
      </section>

      {message ? <div className="complaints-message" role="status">{message}</div> : null}

      <div className="complaints-filters">
        <button type="button" className={onlyUnread ? '' : 'on'} onClick={() => setOnlyUnread(false)}>
          الكل ({rows.length})
        </button>
        <button type="button" className={onlyUnread ? 'on' : ''} onClick={() => setOnlyUnread(true)}>
          غير مقروءة{unread ? ` (${unread})` : ''}
        </button>
      </div>

      <div className="complaints-body">
        <ul className="complaints-list">
          {loading && !rows.length ? <li className="complaints-empty">جارٍ تحميل الشكاوى…</li> : null}
          {!loading && !visible.length ? (
            <li className="complaints-empty">
              <Inbox size={22} />
              {onlyUnread
                ? 'مفيش شكاوى جديدة. كل اللي وصل اتقري.'
                : 'مفيش شكاوى لسه. أول ما عميل يبعت شكوى من الكود اللي على الفاتورة هتظهر هنا.'}
            </li>
          ) : null}
          {visible.map((row) => {
            const isUnread = !row.read_at
            return (
              <li key={row.id}>
                <button
                  type="button"
                  className={`complaints-item ${isUnread ? 'unread' : ''} ${selectedId === row.id ? 'selected' : ''}`}
                  onClick={() => void open(row)}
                >
                  <span className="complaints-item-mark" aria-hidden="true" />
                  <span className="complaints-item-body">
                    <span className="complaints-item-top">
                      <b>{ratingLabel(row.rating) || reasonLabel(row.reason) || 'شكوى'}</b>
                      <small>{whenLabel(row.created_at)}</small>
                    </span>
                    <span className="complaints-item-text">{row.body || 'من غير كلام، تقييم بس.'}</span>
                    <span className="complaints-item-meta">
                      {reasonLabel(row.reason) ? <span>{reasonLabel(row.reason)}</span> : null}
                      {row.phone ? <span dir="ltr">{row.phone}</span> : null}
                      {isUnread ? <span className="complaints-new">جديدة</span> : null}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>

        <article className={`complaints-detail ${selected ? '' : 'empty'}`}>
          {selected ? (
            <>
              <header className="complaints-detail-head">
                <div>
                  <b>{ratingLabel(selected.rating) || 'شكوى'}</b>
                  <small>{whenLabel(selected.created_at)}</small>
                </div>
                <span className="complaints-detail-state">{selected.read_at ? 'مقروءة' : 'جديدة'}</span>
              </header>
              <dl className="complaints-facts">
                {selected.rating ? (
                  <div>
                    <dt>التقييم</dt>
                    <dd>{ratingLabel(selected.rating)}</dd>
                  </div>
                ) : null}
                {selected.reason ? (
                  <div>
                    <dt>السبب</dt>
                    <dd>{reasonLabel(selected.reason)}</dd>
                  </div>
                ) : null}
                {selected.phone ? (
                  <div>
                    <dt>رقم العميل</dt>
                    <dd dir="ltr">{selected.phone}</dd>
                  </div>
                ) : null}
              </dl>
              <p className="complaints-detail-text">
                {selected.body || 'العميل بعت تقييم من غير كلام.'}
              </p>
              {selected.phone ? (
                <p className="complaints-detail-note">
                  الرقم ده اللي العميل كتبه بنفسه، واختياري. لو حبيت تتواصل معاه اتصل بيه من التليفون.
                </p>
              ) : (
                <p className="complaints-detail-note">العميل ما سابش رقم، فمفيش تواصل مباشر.</p>
              )}
            </>
          ) : (
            <p>اختار شكوى من القايمة عشان تقراها.</p>
          )}
        </article>
      </div>
    </div>
  )
}
