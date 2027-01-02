import { useEffect, useMemo, useRef, useState } from 'react'
import { formatDateValue } from '../lib/businessDay'
import { ArrowRight, Search, Plus, Minus, Save, ShoppingBasket, UserRound, Phone, MapPin, Pencil, Trash2, Wifi } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { currentDeviceId } from '../lib/deviceId'
import { printAssignedOrderItemsInBackground, printModernReceiptInBackground } from './receiptPrinter'
import { LiveClock } from '../components/LiveClock'
import ConnectionStatus from '../components/ConnectionStatus'
import { describeDbError, isUniqueViolation } from '../lib/dbErrors'
import { normalizeAmountInput, normalizeIntegerInput, toNumber } from '../lib/numbers'
import { screenEnabled } from '../lib/shopScreens'
import logoUrl from '../assets/egsoft-logo.png'
import { showMessage } from '../lib/dialogs'
import { currentDevice, listHallAssignments, tablesForDevice } from '../lib/deviceHalls'
import {
  closeWifiForOrder,
  formatWifiClock,
  formatWifiElapsed,
  pauseWifiSession,
  recalcWifiLinesForOrder,
  resumeWifiSession,
  sessionSlices,
  startWifiSession,
  stopWifiSession,
  wifiElapsedMinutesOf,
  wifiLineTotal,
  wifiLines as buildWifiLines,
  type WifiSession,
  type WifiTier
} from '../lib/wifiSlices'

type Props = { onBack: () => void; initialType?: 'صالة' | 'تيك أواي' | 'دليفري'; initialTableId?: string; existingOrderId?: string; canOpen: (permission:string)=>boolean
  // طلب طاولة جاي من QR: أصنافه بتتملا في السلة، والقرار بيرجع بعد الحفظ أو التراجع.
  initialItems?: { productId: string; variantId?: string | null; qty: number }[]
  tableOrderId?: string
  onTableOrderDecided?: (result: { saved: boolean; invoiceNumber?: number }) => void }

type Category = { id: string; name: string; is_active: boolean; sort_order: number }
type Product = { id: string; name: string; base_price: number; category_id: string; is_active: boolean; sort_order: number; printer_id: string | null }
type DiningTable = { id: string; table_number: number; table_name: string | null }
type Variant = { id:string; product_id:string; name:string; price_delta:number; price_override:number|null; is_active:boolean; printer_id:string|null }
type ExistingOrderLine = { id:string; product_name:string; variant_name:string|null; quantity:number; unit_price:number; line_total:number; service_rate:number; service_amount:number; tax_rate:number; tax_amount:number; notes:string|null; wifi_session_id?:string|null; wifi_slice_index?:number|null }
type ExistingOrderSummary = { invoice_number:number; order_number:number; wifi_amount:number; subtotal:number; delivery_fee:number; discount:number; service_amount:number; tax_amount:number; total:number; service_enabled:boolean; service_rate:number; tax_enabled:boolean; tax_rate:number; created_at:string; order_type:string; status:string; paid_amount:number }
type ChargeRule = { id:string; charge_type:'service'|'tax'; scope_type:'all'|'order_type'|'partition'|'category'|'product'; scope_id:string|null; order_type:string|null; is_enabled:boolean; rate:number }
type CustomerRow = { id:string; name:string; phone:string; landline:string|null; secondary_phone:string|null }
type CustomerAddress = { id:string; label:string; address_line:string; governorate:string|null; city:string|null; street:string|null; building_number:string|null; apartment_number:string|null; floor:string|null; landmark:string|null; delivery_notes:string|null; is_default:boolean }
type WifiSettings = { id:string; is_enabled:boolean; charging_mode:'free'|'paid'; billing_scope:'table'|'device' }
type StockMissing = { product_id:string; variant_id:string|null; inventory_item_id:string; ingredient_name:string; stock_name:string|null; required?:number; total_required?:number; available?:number; unit?:string; reason:string }

export default function NewOrderPage({ onBack, initialType = 'دليفري', initialTableId = '', existingOrderId: initialExistingOrderId = '', canOpen, initialItems = [], tableOrderId = '', onTableOrderDecided }: Props) {
  const [autoOrderId, setAutoOrderId] = useState('')
  const existingOrderId = initialExistingOrderId || autoOrderId
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [variants, setVariants] = useState<Variant[]>([])
  const [pendingVariantId, setPendingVariantId] = useState('')
  const [groupPop, setGroupPop] = useState<{ id:string; top:number; left:number } | null>(null)
  const groupPopTimer = useRef<number | null>(null)
  const cancelGroupPopClose = () => { if (groupPopTimer.current !== null) { window.clearTimeout(groupPopTimer.current); groupPopTimer.current = null } }
  const scheduleGroupPopClose = () => { cancelGroupPopClose(); groupPopTimer.current = window.setTimeout(() => setGroupPop(null), 240) }
  const [category, setCategory] = useState('')
  const [type, setType] = useState(initialType)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<{ uid: string; productId: string; variantId?: string; variantName?: string; name: string; price: number; qty: number; notes?: string }[]>([])
  const [pending, setPending] = useState<{ id: string; name: string; price: number; category: string } | null>(null)
  const [restaurantId, setRestaurantId] = useState('')
  // اسم المطعم والفرع من قاعدة البيانات، وحالة الوردية من يوم التشغيل المفتوح.
  const [restaurantName, setRestaurantName] = useState('')
  const [branchName, setBranchName] = useState('')
  const [shiftOpen, setShiftOpen] = useState<boolean | null>(null)
  const [chargeRules, setChargeRules] = useState<ChargeRule[]>([])
  const [categoryPartitionIds, setCategoryPartitionIds] = useState<Record<string,string>>({})
  const [branchId, setBranchId] = useState('')
  const [tables, setTables] = useState<DiningTable[]>([])
  const [tableId, setTableId] = useState('')
  const [saving, setSaving] = useState(false)
  const [deliveryFee, setDeliveryFee] = useState(0)
  const [deliveryFeeDraft, setDeliveryFeeDraft] = useState('0')
  const [deliveryFeeConfirmed, setDeliveryFeeConfirmed] = useState(false)
  const [showDeliveryFeeDialog, setShowDeliveryFeeDialog] = useState(false)
  const [stockMissing, setStockMissing] = useState<StockMissing[]>([])
  const [showStockConfirm, setShowStockConfirm] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [showCancelOrderConfirm, setShowCancelOrderConfirm] = useState(false)
  const [customer, setCustomer] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [landline, setLandline] = useState('')
  const [secondaryPhone, setSecondaryPhone] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [customerAddressId, setCustomerAddressId] = useState('')
  const [customerMatches, setCustomerMatches] = useState<CustomerRow[]>([])
  const [customerAddresses, setCustomerAddresses] = useState<CustomerAddress[]>([])
  const [showDeliveryCustomerModal, setShowDeliveryCustomerModal] = useState(initialType === 'دليفري' && !existingOrderId)
  const [deliveryCustomerReady, setDeliveryCustomerReady] = useState(false)
  const [addingAddress, setAddingAddress] = useState(false)
  const [governorate, setGovernorate] = useState('')
  const [city, setCity] = useState('')
  const [street, setStreet] = useState('')
  const [buildingNumber, setBuildingNumber] = useState('')
  const [apartmentNumber, setApartmentNumber] = useState('')
  const [floor, setFloor] = useState('')
  const [landmark, setLandmark] = useState('')
  const [deliveryNotes, setDeliveryNotes] = useState('')
  const [customerLookupLoading, setCustomerLookupLoading] = useState(false)
  const [customerSaveLoading, setCustomerSaveLoading] = useState(false)
  const [customerError, setCustomerError] = useState('')
  const [quantity, setQuantity] = useState('1')
  // تعديل كمية صنف في الطلب الحالي: نافذة بيكتب فيها الرقم، وتأكيد مسح لو الكمية بقت صفر.
  const [qtyEditUid, setQtyEditUid] = useState<string | null>(null)
  const [qtyEditDraft, setQtyEditDraft] = useState('')
  const [qtyRemoveUid, setQtyRemoveUid] = useState<string | null>(null)
  const [lastAddedProductId, setLastAddedProductId] = useState('')
  const [existingOrder, setExistingOrder] = useState<ExistingOrderSummary | null>(null)
  const [existingOrderItems, setExistingOrderItems] = useState<ExistingOrderLine[]>([])
  const [commentTarget, setCommentTarget] = useState<{ kind:'existing'; id:string } | { kind:'new'; key:string } | null>(null)
  const [itemComment, setItemComment] = useState('')
  const [commentSaving, setCommentSaving] = useState(false)
  const [separateNextItem, setSeparateNextItem] = useState(false)
  const [wifiSettings, setWifiSettings] = useState<WifiSettings | null>(null)
  const [wifiTiers, setWifiTiers] = useState<WifiTier[]>([])
  const [wifiSession, setWifiSession] = useState<WifiSession | null>(null)
  const [wifiSnapshot, setWifiSnapshot] = useState<WifiTier[] | null>(null)
  const [wifiDeviceCount, setWifiDeviceCount] = useState(1)
  const [wifiNow, setWifiNow] = useState(Date.now())
  const [wifiBusy, setWifiBusy] = useState(false)
  // إعادة تحميل الأوردر بعد أي تغيير في جلسة الواي فاي (سطر جديد أو رقم اتغيّر).
  const [orderReloadKey, setOrderReloadKey] = useState(0)
  useEffect(() => {
    const loadMenu = async () => {
      if (!supabase) return
      const [rest, cats, items, branch, variantRows] = await Promise.all([
        supabase.from('restaurants').select('id,name').order('is_active',{ascending:false}).limit(1).maybeSingle(),
        supabase.from('menu_categories').select('id,name,is_active,sort_order,partition_id').eq('is_active', true).order('sort_order'),
        supabase.from('products').select('id,name,base_price,category_id,is_active,sort_order,printer_id').eq('is_active', true).order('sort_order'),
        supabase.from('branches').select('id,name').eq('is_active', true).limit(1).maybeSingle(),
        supabase.from('product_variants').select('id,product_id,name,price_delta,price_override,is_active,printer_id').eq('is_active',true).order('sort_order')
      ])
      if (rest.data) setRestaurantName(String((rest.data as { name?: string | null }).name || ''))
      if (branch.data) setBranchName(String((branch.data as { name?: string | null }).name || ''))
      if (rest.data?.id) {
        setRestaurantId(rest.data.id)
        const [rules, wifi] = await Promise.all([
          supabase.from('restaurant_charge_rules').select('id,charge_type,scope_type,scope_id,order_type,is_enabled,rate').eq('restaurant_id',rest.data.id),
          supabase.from('wifi_settings').select('id,is_enabled,charging_mode,billing_scope').eq('restaurant_id',rest.data.id).maybeSingle()
        ])
        if (!rules.error) setChargeRules((rules.data || []) as ChargeRule[])
        if (!wifi.error && wifi.data) {
          setWifiSettings(wifi.data as WifiSettings)
          const tiers = await supabase.from('wifi_price_tiers').select('id,from_minute,to_minute,price,is_free,sort_order').eq('settings_id',wifi.data.id).order('sort_order')
          if (!tiers.error) setWifiTiers((tiers.data || []) as WifiTier[])
        }
      }
      if (branch.data?.id) {
        setBranchId(branch.data.id)
        const halls = await supabase.from('dining_halls').select('id').eq('branch_id', branch.data.id).eq('is_active', true)
        if (halls.data?.length) {
          const tableRows = await supabase.from('dining_tables').select('id,hall_id,table_number,table_name').in('hall_id', halls.data.map(h => h.id)).eq('is_active', true).order('table_number')
          if (!tableRows.error && tableRows.data) {
            // نفس قاعدة شاشة الصالات: الجهاز بيفتح أوردر على طاولات صالاته بس،
            // والجهاز اللي مفيش عليه ولا صالة بيفتح على كل الطاولات زي الأول.
            const [identity, assignments] = await Promise.all([currentDevice(), listHallAssignments()])
            const rows = (tableRows.data as { id: string; hall_id: string; table_number: number; table_name: string | null }[])
              .map(row => ({ id: row.id, hallId: String(row.hall_id || ''), table_number: row.table_number, table_name: row.table_name }))
            const mine = tablesForDevice(rows, assignments, identity.deviceId)
            setTables(mine.map(row => ({ id: row.id, table_number: row.table_number, table_name: row.table_name })))
            // الطاولة اللي جاية من شاشة الصالات تفضل مختارة لو هي من صالات الجهاز.
            setTableId(initialTableId && mine.some(row => row.id === initialTableId) ? initialTableId : (mine[0]?.id || ''))
          }
        }
      }
      if (!cats.error && cats.data) { const loadedCategories = cats.data as (Category & {partition_id:string})[]; setCategories(loadedCategories); setCategoryPartitionIds(Object.fromEntries(loadedCategories.map(row=>[row.id,row.partition_id]))); setCategory(old => old || loadedCategories[0]?.id || '') }
      if (!items.error && items.data) setProducts(items.data as Product[])
      if (!variantRows.error && variantRows.data) setVariants(variantRows.data as Variant[])
    }
    void loadMenu()
  }, [])
  useEffect(() => {
    if (type === 'دليفري' && !existingOrderId && !deliveryCustomerReady) setShowDeliveryCustomerModal(true)
  }, [type, existingOrderId, deliveryCustomerReady])

  // حالة الوردية بتتقرأ كل شوية، فالشارة بتفضل صح لو اليوم اتفتح أو اتقفل والشاشة مفتوحة.
  // لو قراءة الفرع نفسها فشلت، بندور على الفرع تاني بدل ما الشارة تفضل «جارٍ التحقق» للأبد.
  useEffect(() => {
    if (!supabase) return
    const db = supabase
    let active = true
    let inFlight = false
    const readShift = async () => {
      // مفيش قراءة والتايمر شغال في الخلفية، ومفيش طلبات متراكبة لو الشبكة بطيئة.
      if (inFlight || document.hidden) return
      inFlight = true
      try {
        let targetBranch = branchId
        if (!targetBranch) {
          const branch = await db.from('branches').select('id').eq('is_active', true).order('created_at').limit(1).maybeSingle()
          if (!active) return
          targetBranch = branch.data?.id || ''
          if (targetBranch) setBranchId(targetBranch)
        }
        if (!targetBranch) { setShiftOpen(null); return }
        const openDay = await db.from('business_days').select('id').eq('branch_id', targetBranch).eq('status','open').order('opened_at',{ascending:false}).limit(1).maybeSingle()
        if (!active) return
        // قراءة فاشلة معناها «مش عارفين»، مش «مفيش وردية».
        setShiftOpen(openDay.error ? null : Boolean(openDay.data?.id))
      } finally { inFlight = false }
    }
    void readShift()
    const timer = window.setInterval(() => { void readShift() }, 15000)
    const onVisible = () => { if (!document.hidden) void readShift() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [branchId])

  useEffect(() => {
    let active = true
    let timer: number | undefined
    const digits = phone.replace(/\D/g, '')
    setCustomerLookupLoading(false)
    if (!supabase || !restaurantId || !showDeliveryCustomerModal || digits.length < 3) {
      if (digits.length < 3) setCustomerMatches([])
      return () => { active = false }
    }
    const db = supabase
    timer = window.setTimeout(async () => {
      if (!active) return
      setCustomerLookupLoading(true)
      const result = await db.from('customers')
        .select('id,name,phone,landline,secondary_phone')
        .eq('restaurant_id', restaurantId)
        .ilike('phone', `${digits}%`)
        .order('name')
        .limit(8)
      if (!active) return
      if (!result.error) setCustomerMatches((result.data || []) as CustomerRow[])
      setCustomerLookupLoading(false)
    }, 350)
    return () => {
      active = false
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [phone, restaurantId, showDeliveryCustomerModal])

  const chooseSavedCustomer = async (row: CustomerRow) => {
    if (!supabase) return
    setCustomerId(row.id)
    setCustomer(row.name)
    setPhone(row.phone)
    setLandline(row.landline || '')
    setSecondaryPhone(row.secondary_phone || '')
    setCustomerError('')
    setAddingAddress(false)
    const result = await supabase.from('customer_addresses')
      .select('id,label,address_line,governorate,city,street,building_number,apartment_number,floor,landmark,delivery_notes,is_default')
      .eq('customer_id', row.id)
      .order('is_default', { ascending:false })
      .order('created_at')
    if (result.error) { setCustomerError('تعذر تحميل عناوين العميل: ' + describeDbError(result.error, 'تعذر تنفيذ العملية')); return }
    const rows = (result.data || []) as CustomerAddress[]
    setCustomerAddresses(rows)
    setCustomerAddressId('')
    clearAddressFields()
    if (!rows.length) setAddingAddress(true)
  }

  const clearAddressFields = () => {
    setAddress(''); setGovernorate(''); setCity(''); setStreet(''); setBuildingNumber('')
    setApartmentNumber(''); setFloor(''); setLandmark(''); setDeliveryNotes('')
  }

  const chooseSavedAddress = (id: string) => {
    const selectedAddress = customerAddresses.find(item => item.id === id)
    if (!selectedAddress) return
    setCustomerAddressId(id)
    setAddress(selectedAddress.address_line)
    setGovernorate(selectedAddress.governorate || '')
    setCity(selectedAddress.city || '')
    setStreet(selectedAddress.street || '')
    setBuildingNumber(selectedAddress.building_number || '')
    setApartmentNumber(selectedAddress.apartment_number || '')
    setFloor(selectedAddress.floor || '')
    setLandmark(selectedAddress.landmark || '')
    setDeliveryNotes(selectedAddress.delivery_notes || '')
    setAddingAddress(false)
    setDeliveryCustomerReady(true)
    setShowDeliveryCustomerModal(false)
  }

  const startDeliveryOrder = () => {
    if (!customerId || !customerAddressId || !address.trim()) {
      setCustomerError('اختار عميل وعنوان محفوظ الأول.')
      return
    }
    setDeliveryCustomerReady(true)
    setShowDeliveryCustomerModal(false)
    setCustomerError('')
  }

  const saveDeliveryCustomer = async () => {
    if (!supabase || !restaurantId) return
    const cleanPhone = phone.replace(/\D/g, '')
    if (!customer.trim() || !cleanPhone || !address.trim()) {
      setCustomerError('الاسم ورقم الموبايل والعنوان الأساسي بيانات مطلوبة.')
      return
    }
    setCustomerSaveLoading(true)
    setCustomerError('')
    let savedCustomerId = customerId
    if (!savedCustomerId) {
      const possibleDuplicate = await supabase.from('customers')
        .select('id,name,phone')
        .eq('restaurant_id', restaurantId)
        .ilike('phone', '%' + cleanPhone + '%')
      const duplicate = (possibleDuplicate.data || []).find(row => String(row.phone).replace(/\D/g, '') === cleanPhone)
      if (duplicate) {
        setCustomerError('رقم الموبايل مسجل بالفعل. اختار العميل الموجود من نتائج البحث بدل تسجيله مرة تانية.')
        setCustomerSaveLoading(false)
        return
      }
      const created = await supabase.from('customers').insert({
        restaurant_id: restaurantId, name: customer.trim(), phone: cleanPhone,
        landline: landline.trim() || null, secondary_phone: secondaryPhone.trim() || null
      }).select('id').single()
      if (created.error || !created.data) {
        setCustomerError(created.error?.code === '23505' ? 'رقم الموبايل مسجل بالفعل. اختار العميل الموجود من نتائج البحث.' : describeDbError(created.error, 'تعذر حفظ بيانات العميل'))
        setCustomerSaveLoading(false)
        return
      }
      savedCustomerId = created.data.id
      setCustomerId(savedCustomerId)
    } else {
      const updated = await supabase.from('customers').update({
        name: customer.trim(), phone: cleanPhone,
        landline: landline.trim() || null, secondary_phone: secondaryPhone.trim() || null
      }).eq('id', savedCustomerId)
      if (updated.error) {
        setCustomerError('تعذر تحديث بيانات العميل: ' + describeDbError(updated.error, 'تعذر تنفيذ العملية'))
        setCustomerSaveLoading(false)
        return
      }
    }

    if (!customerAddressId || addingAddress) {
      const createdAddress = await supabase.from('customer_addresses').insert({
        customer_id: savedCustomerId,
        label: customerAddresses.length ? 'عنوان جديد' : 'العنوان الأساسي',
        address_line: address.trim(),
        governorate: governorate.trim() || null, city: city.trim() || null,
        street: street.trim() || null, building_number: buildingNumber.trim() || null,
        apartment_number: apartmentNumber.trim() || null, floor: floor.trim() || null,
        landmark: landmark.trim() || null, delivery_notes: deliveryNotes.trim() || null,
        is_default: customerAddresses.length === 0
      }).select('id').single()
      if (createdAddress.error || !createdAddress.data) {
        setCustomerError(describeDbError(createdAddress.error, 'تعذر حفظ العنوان'))
        setCustomerSaveLoading(false)
        return
      }
      setCustomerAddressId(createdAddress.data.id)
    }
    setPhone(cleanPhone)
    setDeliveryCustomerReady(true)
    setCustomerSaveLoading(false)
  }

  useEffect(() => {
    const loadExistingOrder = async () => {
      if (!supabase || !existingOrderId) { setExistingOrder(null); setExistingOrderItems([]); return }
      // الأرقام بتتحسب من جديد قبل العرض: الدقايق اللي عدّت على جلسة الواي فاي هي اللي بتحدد السعر.
      await recalcWifiLinesForOrder(supabase, existingOrderId)
      const [orderResult, itemsResult] = await Promise.all([
        supabase.from('orders').select('invoice_number,order_number,wifi_amount,subtotal,delivery_fee,discount,service_amount,tax_amount,total,service_enabled,service_rate,tax_enabled,tax_rate,created_at,order_type,status,paid_amount').eq('id',existingOrderId).single(),
        supabase.from('order_items').select('id,product_name,variant_name,quantity,unit_price,line_total,service_rate,service_amount,tax_rate,tax_amount,notes,wifi_session_id,wifi_slice_index').eq('order_id',existingOrderId).order('created_at')
      ])
      if (!orderResult.error && orderResult.data) setExistingOrder({
        invoice_number:Number(orderResult.data.invoice_number),order_number:Number(orderResult.data.order_number),wifi_amount:Number(orderResult.data.wifi_amount || 0),
        subtotal:Number(orderResult.data.subtotal),delivery_fee:Number(orderResult.data.delivery_fee || 0),discount:Number(orderResult.data.discount),
        service_amount:Number(orderResult.data.service_amount),tax_amount:Number(orderResult.data.tax_amount),
        total:Number(orderResult.data.total),service_enabled:orderResult.data.service_enabled,service_rate:Number(orderResult.data.service_rate),
        tax_enabled:orderResult.data.tax_enabled,tax_rate:Number(orderResult.data.tax_rate),created_at:orderResult.data.created_at,
        order_type:orderResult.data.order_type,status:orderResult.data.status,paid_amount:Number(orderResult.data.paid_amount)
      })
      if (!itemsResult.error) setExistingOrderItems((itemsResult.data || []) as ExistingOrderLine[])
    }
    void loadExistingOrder()
  }, [existingOrderId, orderReloadKey])
  useEffect(() => {
    if (!supabase || type !== 'صالة' || !tableId) { setWifiSession(null); return }
    let active = true
    const db = supabase
    const loadSession = async () => {
      // الجلسة المتوقفة مؤقتًا لسه مفتوحة على الطاولة، فبتظهر هنا زي الشغالة عشان تتشغّل تاني.
      let sessionQuery = db.from('wifi_sessions').select('id,order_id,table_id,started_at,ended_at,device_count,billing_scope,status,price_snapshot,paused_at,paused_ms').order('started_at',{ascending:false}).limit(1)
      sessionQuery = existingOrderId ? sessionQuery.eq('order_id',existingOrderId).in('status',['running','paused','stopped']) : sessionQuery.eq('table_id',tableId).in('status',['running','paused'])
      let result = await sessionQuery.maybeSingle()
      if (result.error && /price_snapshot|paused_at|paused_ms/i.test(result.error.message || '')) {
        let fallback = db.from('wifi_sessions').select('id,order_id,table_id,started_at,ended_at,device_count,billing_scope,status').order('started_at',{ascending:false}).limit(1)
        fallback = existingOrderId ? fallback.eq('order_id',existingOrderId).in('status',['running','paused','stopped']) : fallback.eq('table_id',tableId).in('status',['running','paused'])
        result = await fallback.maybeSingle()
      }
      if (active && !result.error && result.data) {
        setWifiSession(result.data as WifiSession)
        setWifiDeviceCount(Number(result.data.device_count || 1))
        setWifiSnapshot(Array.isArray((result.data as WifiSession).price_snapshot) ? (result.data as WifiSession).price_snapshot as WifiTier[] : null)
      } else if (active && !result.data) { setWifiSession(null); setWifiSnapshot(null) }
    }
    void loadSession()
    return () => { active = false }
  }, [tableId, type, wifiSettings?.id])

  useEffect(() => {
    if (!wifiSession) return
    const timer = window.setInterval(() => setWifiNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [wifiSession?.id])

  // العداد بيتوقف وهو متوقف مؤقتًا، فالدقايق اللي بتتعرض هي اللي هتتحاسب فعلاً.
  const wifiElapsed = wifiSession ? wifiElapsedMinutesOf(wifiSession, wifiNow) : 0
  const activeWifiTiers = (wifiSnapshot && wifiSnapshot.length ? wifiSnapshot : wifiTiers) as WifiTier[]
  const wifiSessionSlices = wifiSession ? sessionSlices(wifiSession, activeWifiTiers, wifiSettings?.charging_mode === 'free' ? 'free' : 'paid') : []
  const liveWifiSession = wifiSession && wifiSession.billing_scope === 'device' ? { ...wifiSession, device_count: wifiDeviceCount } : wifiSession
  // السطور بتتحسب لايف من الدقايق اللي عدّت، مش من رقم محفوظ، فالعرض دايمًا محدّث.
  const liveWifiLines = liveWifiSession ? buildWifiLines(liveWifiSession, wifiSessionSlices, wifiNow) : []
  const liveWifiTotal = wifiLineTotal(liveWifiLines)
  const storedWifiTotal = existingOrderItems.filter(item => item.wifi_session_id).reduce((sum, item) => sum + Number(item.line_total || 0), 0)
  const wifiCharge = liveWifiTotal

  const startWifi = async () => {
    if (!supabase || !restaurantId || !branchId || !tableId || !wifiSettings || wifiBusy) return
    setWifiBusy(true); setSaveError('')
    let sessionOrderId = existingOrderId
    if (!sessionOrderId) {
      const openOnTable = await supabase.from('orders').select('id').eq('table_id',tableId).eq('status','open').order('created_at',{ascending:false}).limit(1).maybeSingle()
      sessionOrderId = openOnTable.data?.id || ''
      if (!sessionOrderId) {
        const opened = await supabase.from('orders').insert({
          restaurant_id:restaurantId, branch_id:branchId, order_type:'dine_in', table_id:tableId,
          subtotal:0, discount:0, service_amount:0, tax_amount:0, wifi_amount:0, total:0, paid_amount:0, status:'open',
          device_id: await currentDeviceId()
        }).select('id').single()
        if (opened.error || !opened.data) { setSaveError('تعذر فتح طلب على الطاولة: ' + describeDbError(opened.error, 'خطأ غير معروف')); setWifiBusy(false); return }
        sessionOrderId = opened.data.id
      }
      setAutoOrderId(sessionOrderId)
    }
    const started = await startWifiSession(supabase, {
      restaurantId, branchId, tableId, orderId: sessionOrderId,
      tiers: wifiTiers, chargingMode: wifiSettings.charging_mode,
      billingScope: wifiSettings.billing_scope, devices: wifiDeviceCount
    })
    if (started.error || !started.session) { setSaveError(started.error || 'تعذر بدء جلسة الواي فاي.'); setWifiBusy(false); return }
    setWifiSession(started.session)
    setWifiSnapshot(Array.isArray(started.session.price_snapshot) ? started.session.price_snapshot : [])
    setWifiNow(Date.now())
    setOrderReloadKey(key => key + 1)
    setWifiBusy(false)
  }

  const stopWifi = async () => {
    if (!supabase || !wifiSession || (wifiSession.status !== 'running' && wifiSession.status !== 'paused') || wifiBusy) return
    setWifiBusy(true)
    const stopped = await stopWifiSession(supabase, wifiSession, {
      tiers: activeWifiTiers,
      chargingMode: wifiSettings?.charging_mode === 'free' ? 'free' : 'paid'
    })
    if (stopped.error) { setSaveError(stopped.error); setWifiBusy(false); return }
    setWifiSession(old => old ? { ...old, status: 'stopped', ended_at: new Date().toISOString() } : old)
    setWifiNow(Date.now())
    setOrderReloadKey(key => key + 1)
    setWifiBusy(false)
  }

  // إيقاف مؤقت: العداد بيقف عند اللحظة دي، والجلسة تفضل على الطاولة عشان ترجع تشتغل تاني.
  const pauseWifi = async () => {
    if (!supabase || !wifiSession || wifiSession.status !== 'running' || wifiBusy) return
    setWifiBusy(true); setSaveError('')
    const paused = await pauseWifiSession(supabase, wifiSession, {
      tiers: activeWifiTiers,
      chargingMode: wifiSettings?.charging_mode === 'free' ? 'free' : 'paid'
    })
    if (paused.error) { setSaveError(paused.error); setWifiBusy(false); return }
    setWifiSession(old => old ? { ...old, status: 'paused', paused_at: paused.paused_at || new Date().toISOString() } : old)
    setWifiNow(Date.now())
    setOrderReloadKey(key => key + 1)
    setWifiBusy(false)
  }

  // تشغيل تاني: الدقايق بتكمّل من آخر دقيقة اتحسبت، والوقت اللي كانت واقفة فيه بيتخصم منها.
  const resumeWifi = async () => {
    if (!supabase || !wifiSession || wifiSession.status !== 'paused' || wifiBusy) return
    setWifiBusy(true); setSaveError('')
    const resumed = await resumeWifiSession(supabase, wifiSession, {
      tiers: activeWifiTiers,
      chargingMode: wifiSettings?.charging_mode === 'free' ? 'free' : 'paid'
    })
    if (resumed.error) { setSaveError(resumed.error); setWifiBusy(false); return }
    setWifiSession(old => old ? { ...old, status: 'running', paused_at: null, paused_ms: resumed.paused_ms ?? old.paused_ms ?? 0 } : old)
    setWifiNow(Date.now())
    setOrderReloadKey(key => key + 1)
    setWifiBusy(false)
  }

  const changeWifiDevices = async (count:number) => {
    const next=Math.max(1,Math.min(50,count))
    setWifiDeviceCount(next)
    if (supabase && wifiSession && wifiSession.billing_scope==='device') {
      const updated=await supabase.from('wifi_sessions').update({device_count:next}).eq('id',wifiSession.id).in('status',['running','paused'])
      if(updated.error) setSaveError('تعذر تحديث عدد الأجهزة: ' + describeDbError(updated.error, 'تعذر تنفيذ العملية'))
      else if (existingOrderId) await recalcWifiLinesForOrder(supabase, existingOrderId)
    }
  }

  const shown = useMemo(() => products.filter(p => p.category_id === category && p.name.includes(query)), [products, category, query])
  const total = useMemo(() => selected.reduce((sum, item) => sum + item.price * item.qty, 0), [selected])
  // إجمالي الأوردر في الشاشة: أصنافه المحفوظة (من غير سطور الواي فاي المحسوبة) + سطور الواي فاي لايف + الجديد.
  const fullOrderTotal = useMemo(() => existingOrderItems.filter(item => !item.wifi_session_id).reduce((sum, item) => sum + Number(item.line_total), 0) + total + liveWifiTotal, [existingOrderItems, total, liveWifiTotal])
  const wifiTilePrice = wifiSettings?.charging_mode === 'free' ? 'مجانية' : (wifiTiers.length ? Number(wifiTiers[0].price).toFixed(2) : '—')
  const orderTypeKey = type === 'صالة' ? 'dine_in' : type === 'تيك أواي' ? 'takeaway' : 'delivery'
  const getRate = (item: typeof selected[number], charge: 'service'|'tax') => {
    const product = products.find(p=>p.id===item.productId)
    const categoryId = product?.category_id || ''
    const partitionId = categoryPartitionIds[categoryId] || ''
    const priority: Record<string,number> = {product:4,category:3,partition:2,order_type:1,all:0}
    const matching = chargeRules.filter(rule=>rule.charge_type===charge && (!rule.order_type || rule.order_type===orderTypeKey) && (rule.scope_type==='all' || (rule.scope_type==='order_type' && rule.order_type===orderTypeKey) || (rule.scope_type==='product' && rule.scope_id===item.productId) || (rule.scope_type==='category' && rule.scope_id===categoryId) || (rule.scope_type==='partition' && rule.scope_id===partitionId))).sort((a,b)=>priority[b.scope_type]-priority[a.scope_type] || Number(Boolean(b.order_type))-Number(Boolean(a.order_type)))
    if(matching.length)return matching[0].is_enabled?Number(matching[0].rate):0
    return 0
  }
  const selectedService = useMemo(() => selected.reduce((sum,item)=>sum+Number((item.price*item.qty*getRate(item,'service')/100).toFixed(2)),0), [selected, chargeRules, products, categoryPartitionIds, orderTypeKey])
  const selectedTax = useMemo(() => selected.reduce((sum,item)=>sum+Number((item.price*item.qty*getRate(item,'tax')/100).toFixed(2)),0), [selected, chargeRules, products, categoryPartitionIds, orderTypeKey])
  const pendingVariants = useMemo(() => pending ? variants.filter(v=>v.product_id===pending.id) : [], [pending, variants])
  const pendingSelectedVariant = pendingVariants.find(v=>v.id===pendingVariantId)
  // أصناف طلب الطاولة: بنحوّل اللي جاي من الموقع لأصناف عندنا بالسعر اللي على الصنف
  // نفسه (سعر الموقع ممكن يكون قديم)، وبنحطها مرة واحدة بس عشان إعادة التحميل ما تكررهاش.
  const prefilled = useRef(false)
  useEffect(() => {
    if (prefilled.current || !tableOrderId || !initialItems.length || !products.length) return
    prefilled.current = true
    const lines = initialItems.map(item => {
      const product = products.find(row => row.id === item.productId)
      const variant = item.variantId ? variants.find(row => row.id === item.variantId) : undefined
      if (!product) return null
      const price = variant ? Number(variant.price_override ?? (product.base_price + Number(variant.price_delta || 0))) : Number(product.base_price)
      return { uid: crypto.randomUUID(), productId: product.id, variantId: variant?.id, variantName: variant?.name, name: product.name, price, qty: Math.max(1, Number(item.qty) || 1), notes: '' }
    }).filter(Boolean) as typeof selected
    if (lines.length) setSelected(old => old.length ? old : lines)
  }, [products, variants, initialItems, tableOrderId])

  const add = (p: { id: string; name: string; price: number; variantId?: string; variantName?: string }) => setSelected(old => {
    const amount = Math.max(1, Number(quantity) || 1)
    const foundIndex = separateNextItem ? -1 : old.findIndex(item => item.productId === p.id && item.variantId === p.variantId && !item.notes)
    return foundIndex >= 0 ? old.map((item,index) => index === foundIndex ? { ...item, qty: item.qty + amount } : item) : [...old, { uid: crypto.randomUUID(), productId: p.id, variantId:p.variantId, variantName:p.variantName, name: p.name, price: Number(p.price), qty: amount, notes:'' }]
  })

  const handleProductClick = (product: Product) => {
    const productVariants = variants.filter(v => v.product_id === product.id)
    setPending({ id: product.id, name: product.name, price: Number(product.base_price), category })
    setPendingVariantId('')
    if (productVariants.length) return
    add({ id: product.id, name: product.name, price: Number(product.base_price) })
    setLastAddedProductId(product.id)
    window.setTimeout(() => setLastAddedProductId(current => current === product.id ? '' : current), 450)
    setPending(null)
    setQuantity('1')
  }

  const confirmAdd = () => {
    const amount = Math.max(1, Number(quantity) || 1)
    if (pending) { const variant=variants.find(v=>v.id===pendingVariantId && v.product_id===pending.id); const price=variant ? Number(variant.price_override ?? (Number(pending.price)+Number(variant.price_delta))) : pending.price; add({...pending,price,variantId:variant?.id,variantName:variant?.name}); setPending(null); setPendingVariantId(''); setQuantity('1') }
  }

  // فتح نافذة كتابة كمية الصنف: بتبدأ بالكمية الحالية محددة، فأول رقم بيكتبه بيستبدلها.
  const openQtyEditor = (uid: string) => {
    const item = selected.find(row => row.uid === uid)
    if (!item) return
    setQtyEditUid(uid)
    setQtyEditDraft(String(item.qty))
  }

  const closeQtyEditor = () => { setQtyEditUid(null); setQtyEditDraft('') }

  // + و − : الكمية بتتغير على طول، والناقص من 1 بيسأل قبل ما يمسح الصنف.
  const changeQty = (uid: string, delta: number) => {
    const item = selected.find(row => row.uid === uid)
    if (!item) return
    const next = item.qty + delta
    if (next < 1) { setQtyRemoveUid(uid); return }
    setSelected(old => old.map(row => row.uid === uid ? { ...row, qty: next } : row))
  }

  // تطبيق الكمية المكتوبة: الصفر أو الفراغ بيسأل عن مسح الصنف بدل ما يمسحه على طول.
  const applyQtyEdit = () => {
    if (qtyEditUid === null) return
    const target = qtyEditUid
    const amount = Math.floor(Number(qtyEditDraft))
    if (!qtyEditDraft.trim() || !Number.isFinite(amount) || amount < 1) {
      closeQtyEditor()
      setQtyRemoveUid(target)
      return
    }
    setSelected(old => old.map(row => row.uid === target ? { ...row, qty: amount } : row))
    closeQtyEditor()
  }

  const removeItem = (uid: string) => {
    setSelected(old => old.filter(item => item.uid !== uid))
    if (qtyEditUid === uid) closeQtyEditor()
    setQtyRemoveUid(current => current === uid ? null : current)
  }

  const confirmRemoveLine = () => { if (qtyRemoveUid) removeItem(qtyRemoveUid) }

  const openExistingComment = (item: ExistingOrderLine) => { setCommentTarget({kind:'existing',id:item.id}); setItemComment(item.notes || '') }
  const openNewComment = (item: typeof selected[number], index: number) => { setCommentTarget({kind:'new',key:item.uid}); setItemComment(item.notes || '') }
  const saveItemComment = async () => {
    if (!commentTarget) return
    setCommentSaving(true)
    if (commentTarget.kind === 'existing') {
      if (!supabase) { setCommentSaving(false); return }
      const result = await supabase.from('order_items').update({notes:itemComment.trim() || null}).eq('id',commentTarget.id)
      if (result.error) { setSaveError('تعذر حفظ تعليق الصنف: ' + describeDbError(result.error, 'تعذر تنفيذ العملية')); setCommentSaving(false); return }
      setExistingOrderItems(old=>old.map(item=>item.id===commentTarget.id?{...item,notes:itemComment.trim() || null}:item))
    } else {
      setSelected(old=>old.map(item=>item.uid===commentTarget.key?{...item,notes:itemComment.trim()}:item))
    }
    setCommentTarget(null); setItemComment(''); setCommentSaving(false)
  }

  const requestCancelOrder = () => { if (!saving && !customerSaveLoading) setShowCancelOrderConfirm(true) }
  // التراجع لازم يقفل نافذة بيانات العميل ويفضّي المسودة كلها، وإلا تفضل مفتوحة على طلب جديد.
  const resetNewOrderDraft = () => {
    setShowCancelOrderConfirm(false)
    setShowDeliveryCustomerModal(false)
    setShowDeliveryFeeDialog(false)
    setShowStockConfirm(false)
    setSaveError('')
    setCustomer(''); setPhone(''); setLandline(''); setSecondaryPhone('')
    clearAddressFields()
    setCustomerId(''); setCustomerAddressId(''); setCustomerMatches([]); setCustomerAddresses([])
    setCustomerError(''); setDeliveryCustomerReady(false); setAddingAddress(false)
    setSelected([]); setLastAddedProductId(''); setQuantity('1')
    setQtyEditUid(null); setQtyEditDraft(''); setQtyRemoveUid(null)
    setCommentTarget(null); setItemComment(''); setSeparateNextItem(false)
    setDeliveryFeeDraft('0'); setDeliveryFeeConfirmed(false)
  }
  // التراجع من غير حفظ = إرجاع الطلب للطابور، مش رفض: العميل مستني والطلب مش اتقبلش.
  const leaveTableOrder = () => { if (tableOrderId && onTableOrderDecided) onTableOrderDecided({ saved: false }); onBack() }
  const confirmCancelOrder = () => { resetNewOrderDraft(); leaveTableOrder() }

  const saveOrder = async (confirmedWithoutMissing = false, confirmedDeliveryFee?: number) => {
    if (saving) return
    if (!selected.length && !wifiSession) { setSaveError('أضف صنفًا أو شغّل خدمة الواي فاي قبل الحفظ.'); return }
    if (!supabase || !restaurantId || !branchId) return
    if (type === 'صالة' && !tableId) { setSaveError('اختار الطاولة الأول.'); return }
    if (!existingOrderId && type === 'دليفري' && (!deliveryCustomerReady || !customerId || !customerAddressId)) { setShowDeliveryCustomerModal(true); setSaveError('احفظ بيانات العميل والعنوان الأول.'); return }
    if (existingOrderId && existingOrder) {
      if (existingOrder.status === 'cancelled') { setSaveError('لا يمكن إضافة أصناف إلى أوردر ملغي.'); return }
      if (existingOrder.order_type === 'dine_in' && existingOrder.status === 'paid') { setSaveError('الطاولة اتقفلت واتسددت، وممنوع تعديل الأوردر.'); return }
    }
    if (!existingOrderId && type === 'دليفري' && !deliveryFeeConfirmed && confirmedDeliveryFee === undefined) {
      setDeliveryFeeDraft(String(deliveryFee || 0))
      setShowDeliveryFeeDialog(true)
      return
    }
    const deliveryFeeAmount = existingOrderId ? Number(existingOrder?.delivery_fee || 0) : Number(confirmedDeliveryFee ?? deliveryFee)
    setSaving(true); setSaveError('')
    // المخزن لو مقفول من إعدادات المحل: مفيش مراجعة أرصدة ولا تحذير خامات ناقصة، والأوردر بيتحفظ عادي.
    const inventoryOn = screenEnabled('inventory')
    if (!confirmedWithoutMissing && selected.length && inventoryOn) {
      const preview = await supabase.rpc('preview_order_recipe_stock', { p_items: selected.map(item => ({ product_id:item.productId, variant_id:item.variantId || null, quantity:item.qty })) })
      if (preview.error) { setSaveError('تعذر مراجعة المخزون والوصفات: ' + describeDbError(preview.error, 'تعذر تنفيذ العملية')); setSaving(false); return }
      const missing = (preview.data?.missing || []) as StockMissing[]
      if (missing.length) {
        const unique = Array.from(new Map(missing.map(item => [item.product_id + '|' + (item.variant_id || '') + '|' + item.inventory_item_id, item])).values())
        setStockMissing(unique); setShowStockConfirm(true); setSaving(false); return
      }
    }
    const subtotal = Number(total.toFixed(2))
    const service = selected.reduce((sum,item)=>sum+Number((item.price*item.qty*getRate(item,'service')/100).toFixed(2)),0)
    const tax = selected.reduce((sum,item)=>sum+Number((item.price*item.qty*getRate(item,'tax')/100).toFixed(2)),0)
    const grandTotal = Number((subtotal + service + tax + deliveryFeeAmount).toFixed(2))
    const orderType = type === 'صالة' ? 'dine_in' : type === 'تيك أواي' ? 'takeaway' : 'delivery'
    let orderId = existingOrderId
    let createdHere = false
    // الطاولة ممكن يكون عليها أوردر مفتوح بالفعل (قيد أوردر مفتوح واحد لكل طاولة)،
    // فبنفتح الأوردر الموجود ونضيف عليه بدل ما نحاول نعمل أوردر تاني.
    if (!orderId && type === 'صالة' && tableId) {
      const openOnTable = await supabase.from('orders').select('id').eq('table_id', tableId).eq('status', 'open').order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (openOnTable.data?.id) {
        setAutoOrderId(openOnTable.data.id)
        setSaveError('الطاولة دي فيها أوردر مفتوح بالفعل، فبيتم إضافة الأصناف عليه.')
        orderId = openOnTable.data.id
      }
    }
    if (!orderId) {
      const created = await supabase.from('orders').insert({
        restaurant_id: restaurantId, branch_id: branchId, order_type: orderType,
        device_id: await currentDeviceId(),
        table_id: type === 'صالة' ? tableId : null,
        customer_name: customer.trim() || null, customer_phone: phone.trim() || null,
        customer_address: type === 'دليفري' ? [address.trim(), governorate.trim(), city.trim(), street.trim(), buildingNumber.trim() ? 'عمارة ' + buildingNumber.trim() : '', apartmentNumber.trim() ? 'شقة ' + apartmentNumber.trim() : '', floor.trim() ? 'الدور ' + floor.trim() : '', landmark.trim() ? 'علامة مميزة: ' + landmark.trim() : '', deliveryNotes.trim() ? 'ملاحظات: ' + deliveryNotes.trim() : ''].filter(Boolean).join(' - ') : null,
        customer_id: type === 'دليفري' ? customerId || null : null,
        customer_address_id: type === 'دليفري' ? customerAddressId || null : null,
        customer_landline: type === 'دليفري' ? landline.trim() || null : null,
        customer_secondary_phone: type === 'دليفري' ? secondaryPhone.trim() || null : null,
        subtotal, delivery_fee: deliveryFeeAmount, wifi_amount:0, discount: 0, service_amount: service, tax_amount: tax, total: grandTotal, status: 'open',
        service_enabled:false,service_rate:0,tax_enabled:false,tax_rate:0
      }).select('id').single()
      if (created.error || !created.data) {
        // لو القيد اتمسك رغم المراجعة اللي فوق، بندور على الأوردر المفتوح ونفتحه.
        if (isUniqueViolation(created.error) && type === 'صالة' && tableId) {
          const openOnTable = await supabase.from('orders').select('id').eq('table_id', tableId).eq('status', 'open').order('created_at', { ascending: false }).limit(1).maybeSingle()
          if (openOnTable.data?.id) {
            setAutoOrderId(openOnTable.data.id)
            setSaveError('الطاولة دي فيها أوردر مفتوح بالفعل، فبيتم إضافة الأصناف عليه.')
            orderId = openOnTable.data.id
          } else { setSaveError('الطاولة دي فيها أوردر مفتوح بالفعل.'); setSaving(false); return }
        } else { setSaveError(describeDbError(created.error, 'تعذر إنشاء الطلب')); setSaving(false); return }
      } else { orderId = created.data.id; createdHere = true }
    } else {
      const existing = await supabase.from('orders').select('id,status,order_type').eq('id',orderId).single()
      if (existing.error || !existing.data || existing.data.status === 'cancelled' || (existing.data.order_type === 'dine_in' && existing.data.status === 'paid')) {
        setSaveError(describeDbError(existing.error, 'الطلب غير متاح لإضافة أصناف')); setSaving(false); return
      }
    }
    const lines = selected.map(item => ({
      order_id: orderId, product_id: item.productId, variant_id:item.variantId || null, product_name: item.name, variant_name:item.variantName || null,
      // شاشة المطبخ لو مقفولة، الصنف مابيتحطش على قسم تحضير: مفيش حاجة بتستنى المطبخ.
      kds_partition_id: screenEnabled('kitchen') ? (categoryPartitionIds[products.find(product => product.id === item.productId)?.category_id || ''] || null) : null,
      printer_id: (variants.find(variant => variant.id === item.variantId)?.printer_id || products.find(product => product.id === item.productId)?.printer_id || null),
      quantity: item.qty, unit_price: item.price, line_total: Number((item.price * item.qty).toFixed(2)), service_rate:getRate(item,'service'), service_amount:Number((item.price*item.qty*getRate(item,'service')/100).toFixed(2)), tax_rate:getRate(item,'tax'), tax_amount:Number((item.price*item.qty*getRate(item,'tax')/100).toFixed(2)), notes: item.notes?.trim() || null
    }))
    const savedLines = selected.length ? await supabase.from('order_items').insert(lines).select('id') : { data:[], error:null }
    if (savedLines.error) {
      if (createdHere) await supabase.from('orders').delete().eq('id', orderId)
      setSaveError('تعذر حفظ أصناف الطلب: ' + describeDbError(savedLines.error, 'تعذر تنفيذ العملية'))
      setSaving(false); return
    }
    const stockResult = selected.length && inventoryOn ? await supabase.rpc('apply_order_recipe_stock', {
      p_order_id: orderId,
      p_order_item_ids: (savedLines.data || []).map(row => row.id),
      p_exclusions: confirmedWithoutMissing ? stockMissing.map(item => ({ product_id:item.product_id, variant_id:item.variant_id, inventory_item_id:item.inventory_item_id })) : []
    }) : { data:null, error:null }
    if (stockResult.error || stockResult.data?.needs_confirmation) {
      const insertedIds = (savedLines.data || []).map(row => row.id)
      if (insertedIds.length) await supabase.from('order_items').delete().in('id', insertedIds)
      if (createdHere) await supabase.from('orders').delete().eq('id', orderId)
      if (stockResult.data?.needs_confirmation) {
        const refreshed = await supabase.rpc('preview_order_recipe_stock', { p_items: selected.map(item => ({ product_id:item.productId, variant_id:item.variantId || null, quantity:item.qty })) })
        const missing = (refreshed.data?.missing || []) as StockMissing[]
        const unique = Array.from(new Map(missing.map(item => [item.product_id + '|' + (item.variant_id || '') + '|' + item.inventory_item_id, item])).values())
        setStockMissing(unique); setShowStockConfirm(true)
      } else setSaveError('تعذر خصم خامات الوصفة من المخزن: ' + describeDbError(stockResult.error, 'تعذر تنفيذ العملية'))
      setSaving(false); return
    }
    // سطور الواي فاي بتتحسب من جديد قبل تجميع الإجمالي، عشان الفاتورة تطلع بدقايق اللحظة دي.
    await recalcWifiLinesForOrder(supabase, orderId)
    const allLines = await supabase.from('order_items').select('line_total,service_amount,tax_amount,service_rate,tax_rate').eq('order_id',orderId)
    if (allLines.error) { setSaveError(describeDbError(allLines.error, 'تعذر تنفيذ العملية')); setSaving(false); return }
    const updatedSubtotal = Number((allLines.data || []).reduce((sum,row)=>sum+Number(row.line_total),0).toFixed(2))
    const existingTotals = await supabase.from('orders').select('discount,paid_amount').eq('id',orderId).single()
    const discount = Number(existingTotals?.data?.discount || 0)
    const updatedService = Number((allLines.data || []).reduce((sum,row)=>sum+Number(row.service_amount||0),0).toFixed(2))
    const updatedTax = Number((allLines.data || []).reduce((sum,row)=>sum+Number(row.tax_amount||0),0).toFixed(2))
    const singleRate = (values: number[]) => { const unique = [...new Set(values.filter(value => value > 0))]; return unique.length === 1 ? unique[0] : 0 }
    const updatedServiceEnabled = updatedService > 0
    const updatedServiceRate = singleRate((allLines.data || []).map(row => Number(row.service_rate || 0)))
    const updatedTaxEnabled = updatedTax > 0
    const updatedTaxRate = singleRate((allLines.data || []).map(row => Number(row.tax_rate || 0)))
    const updatedTotal = Number((updatedSubtotal+updatedService+updatedTax+deliveryFeeAmount-discount).toFixed(2))
    if (existingTotals?.data && updatedTotal < Number(existingTotals.data.paid_amount)) {
      const rollbackIds = (savedLines.data || []).map(row => row.id)
      if (rollbackIds.length) {
        const rollbackRows = await supabase.from('order_items').select('id,quantity').in('id', rollbackIds)
        for (const rollback of rollbackRows.data || []) {
          const removedQty = Number(rollback.quantity || 0)
          if (removedQty > 0 && inventoryOn) await supabase.rpc('release_order_item_stock',{p_order_item_id:rollback.id,p_removed_qty:removedQty,p_original_qty:removedQty})
        }
        await supabase.from('order_items').delete().in('id', rollbackIds)
      }
      if (createdHere) await supabase.from('orders').delete().eq('id', orderId)
      setSaveError('الإجمالي الجديد أقل من المبلغ المدفوع بالفعل، فاترجعت الأصناف اللي اتضافت'); setSaving(false); return
    }
    const currentOrder = existingTotals?.data ? await supabase.from('orders').select('order_type,status,paid_amount').eq('id',orderId).single() : null
    if (currentOrder?.error || (currentOrder?.data?.order_type === 'dine_in' && currentOrder.data.status === 'paid') || currentOrder?.data?.status === 'cancelled') {
      setSaveError(currentOrder?.error ? describeDbError(currentOrder.error, 'لا يمكن تعديل هذا الأوردر لأنه مقفول أو ملغي.') : 'لا يمكن تعديل هذا الأوردر لأنه مقفول أو ملغي.')
      setSaving(false)
      return
    }
    const nextStatus = currentOrder?.data && updatedTotal > Number(currentOrder.data.paid_amount) ? 'open' : currentOrder?.data?.status
    const updated = await supabase.from('orders').update({
      subtotal:updatedSubtotal,delivery_fee:deliveryFeeAmount,wifi_amount:0,service_amount:updatedService,tax_amount:updatedTax,total:updatedTotal,
      service_enabled:updatedServiceEnabled,service_rate:updatedServiceRate,tax_enabled:updatedTaxEnabled,tax_rate:updatedTaxRate,
      ...(nextStatus ? {status:nextStatus} : {}),updated_at:new Date().toISOString()
    }).eq('id',orderId)
    if (updated.error) { setSaveError(describeDbError(updated.error, 'تعذر تنفيذ العملية')); setSaving(false); return }
    if (wifiSession) {
      // الجلسة مربوطة بالأوردر من أول ما بدأت؛ بنربطها تاني للأوردر اللي اتحفظ للتو (لو كان جديد).
      const linked = await supabase.from('wifi_sessions').update({order_id:orderId}).eq('id',wifiSession.id)
      if (linked.error) { setSaveError('تم حفظ الطلب لكن تعذر ربط جلسة الواي فاي: ' + describeDbError(linked.error, 'تعذر تنفيذ العملية')); setSaving(false); return }
    }
    // الأوردر اتسجل خلاص قبل أي طباعة، والطباعة بتمشي في الخلفية بعد ما الشاشة تتقفل.
    const savedOrderType = currentOrder?.data?.order_type || orderType
    if (canOpen('orders.print') && (savedLines.data || []).length) {
      printAssignedOrderItemsInBackground(orderId, (savedLines.data || []).map(row => row.id), Boolean(existingOrderId), 400)
    }
    if (canOpen('orders.print') && (savedOrderType === 'takeaway' || savedOrderType === 'delivery')) {
      printModernReceiptInBackground(orderId, undefined, 400)
    }
    // طلب الطاولة: القرار بيتاخد بعد ما الأوردر المحلي اتحفظ فعلًا، وبرقم الفاتورة.
    if (tableOrderId && onTableOrderDecided) {
      const invoice = await supabase.from('orders').select('invoice_number').eq('id', orderId).single()
      onTableOrderDecided({ saved: true, invoiceNumber: Number(invoice.data?.invoice_number || 0) })
    }
    await showMessage(existingOrderId ? 'تمت إضافة الأصناف للطلب بنجاح' : 'تم حفظ الطلب بنجاح')
    onBack()
  }

  // كمية الأصناف بتتعدل للطلب اللي لسه ما اتحفظش بس. الطلب المحفوظ بيتعدل من شاشة الطلبات.
  const linesEditable = canOpen(existingOrderId ? 'orders.edit' : 'orders.create')

  return <div className="new-order-page" dir="rtl">
    <header className="topbar new-order-topbar" dir="rtl">
      <div className="brand"><img className="brand-logo" src={logoUrl} alt="EG SOFT"/><div><b>{restaurantName || 'EGSOFT'}</b><small>{branchName || 'فرع رئيسي'}</small></div></div>
      <div className="header-breadcrumb"><b>طلب جديد</b><span>/</span><small>إضافة طلب</small></div>
      <ConnectionStatus/>
      <div className="clock"><LiveClock withIcon={false}/></div>
      <div className={shiftOpen === true ? 'shift' : shiftOpen === false ? 'shift closed' : 'shift unknown'}><span className={shiftOpen === true ? 'live-dot' : shiftOpen === false ? 'live-dot closed' : 'live-dot unknown'}/> {shiftOpen === true ? 'الوردية مفتوحة' : shiftOpen === false ? 'مفيش وردية مفتوحة' : 'جارٍ التحقق من الوردية'}</div>
      <nav className="new-order-nav"><button className="tab">الصالة</button><button className="tab">التيك أواي</button><button className="tab active">الدليفري</button><button className="tab">الكل</button></nav>
      <div className="new-order-top-actions">
        <button className="new-order-cancel-action" onClick={requestCancelOrder} disabled={saving || customerSaveLoading}>تراجع عن الأوردر</button>
        <button className="primary-btn new-order-top-action" onClick={requestCancelOrder} disabled={saving || customerSaveLoading}><Plus size={15}/> طلب جديد</button>
      </div>
    </header>
    <div className="new-order-layout reference-order-layout">
      <aside className="keypad-panel panel">
        <h3>لوحة الأرقام</h3>
        <div className="quantity-display"><small>الكمية المدخلة</small><b>{quantity}</b></div>
        <div className="keypad">{['9','8','7','6','5','4','3','2','1','مسح','0','⌫'].map(k => <button key={k} disabled={!canOpen(existingOrderId ? 'orders.edit' : 'orders.create')} onClick={() => setQuantity(k === 'مسح' ? '0' : k === '⌫' ? quantity.slice(0, -1) || '0' : quantity === '0' ? k : quantity + k)}>{k}</button>)}</div>
        <div className="quick-qty">{['1+','2+','5+','10+'].map(k => <button key={k} disabled={!canOpen(existingOrderId ? 'orders.edit' : 'orders.create')} onClick={() => setQuantity(String(Number(quantity) + Number(k[0])))}>{k}</button>)}</div>
        <div className="selected-product">
          <small>الصنف المحدد</small>
          {pending ? <p>{pending.name}</p> : <p>اختر صنفًا من القائمة</p>}
          {pendingVariants.length > 0 && <select className="pending-variant-select" value={pendingVariantId} onChange={e => {
            const variant = pendingVariants.find(v => v.id === e.target.value)
            setPendingVariantId(e.target.value)
            if (variant && pending) {
              const price = Number(variant.price_override ?? (pending.price + Number(variant.price_delta)))
              add({ id: pending.id, name: pending.name, price, variantId: variant.id, variantName: variant.name })
              setLastAddedProductId(pending.id)
              window.setTimeout(() => setLastAddedProductId(current => current === pending.id ? '' : current), 450)
              setPending(null)
              setPendingVariantId('')
              setQuantity('1')
            }
          }}><option value="">اختر النوع لإضافته</option>{pendingVariants.map(v => <option key={v.id} value={v.id}>{v.name} · {Number(v.price_override ?? (pending!.price + Number(v.price_delta))).toFixed(2)} ج.م</option>)}</select>}
          <strong>{pending ? Number(pendingSelectedVariant?.price_override ?? (pending.price+Number(pendingSelectedVariant?.price_delta||0))).toFixed(2) : '0.00'} ج.م</strong>
        </div>
        <div className="keypad-cart">
          {selected.length ? selected.map(item => <div className="selected-line" key={item.uid}>
            <span>{item.name}</span>
            <div><span className="qty-stepper"><button type="button" className="qty-minus" title="تقليل الكمية" disabled={!linesEditable} onClick={() => changeQty(item.uid, -1)}><Minus/></button><b>{item.qty}</b><button type="button" className="qty-plus" title="زيادة الكمية" disabled={!linesEditable} onClick={() => changeQty(item.uid, 1)}><Plus/></button></span><button type="button" className="qty-edit" title="تعديل الكمية" disabled={!linesEditable} onClick={() => openQtyEditor(item.uid)}><Pencil/></button><button type="button" className="qty-remove" title="مسح الصنف" disabled={!linesEditable} onClick={() => removeItem(item.uid)}><Trash2/></button></div>
          </div>) : <small className="empty-cart-note">لم تتم إضافة أصناف بعد</small>}
        </div>
        <div className="keypad-value-strip"><span>قيمة الطلب</span><b>{(fullOrderTotal + (type === 'دليفري' ? deliveryFee : 0)).toFixed(2)} ج.م</b></div>
        {saveError && <p className="form-error">{saveError}</p>}<button className="save-order-btn reference-save-order" onClick={()=>void saveOrder()} disabled={saving || !canOpen(existingOrderId ? 'orders.edit' : 'orders.create') || (!selected.length && !wifiSession) || (type === 'دليفري' && !existingOrderId && !deliveryCustomerReady)}><Save/> {saving ? 'جارٍ الحفظ...' : 'حفظ الطلب'}</button>
      </aside>

      <main className="product-area panel reference-product-area">
        <section className="new-order-items">
          <div className="reference-section-head"><b>أصناف الطلب</b><small>{existingOrderItems.filter(item => !item.wifi_session_id).length + selected.length + liveWifiLines.length} أصناف · {existingOrderItems.filter(item => !item.wifi_session_id).reduce((n,item)=>n+item.quantity,0) + selected.reduce((n,item)=>n+item.qty,0) + liveWifiLines.reduce((n,line)=>n+line.quantity,0)} قطعة</small></div>
          <div className="new-order-items-scroll">
            <table className="new-order-items-table">
              <thead><tr><th>م</th><th>اسم الصنف</th><th>التعليق</th><th>السعر</th><th>الكمية</th><th>القيمة</th><th>إجراء</th></tr></thead>
              <tbody>
                {existingOrderItems.filter(item => !item.wifi_session_id).map((item,index) => <tr key={item.id} className="existing-order-item-row" onClick={()=>openExistingComment(item)} title="اضغط لإضافة تعليق للصنف">
                  <td>{index+1}</td><td>{item.product_name}{item.variant_name ? ' - '+item.variant_name : ''}<small className="existing-item-marker" title="موجود في الطلب قبل الإضافة">●</small></td><td className="order-item-comment-cell">{item.notes || '—'}</td><td>{Number(item.unit_price).toFixed(2)}</td><td>{item.quantity}</td><td>{Number(item.line_total).toFixed(2)}</td><td>{item.notes ? '📝' : '＋'}</td>
                </tr>)}
                {selected.map((item,index) => <tr key={item.productId + (item.variantId || '') + index} onClick={()=>openNewComment(item,index)} title="اضغط لإضافة تعليق للصنف">
                  <td>{existingOrderItems.length + index+1}</td><td>{item.name}{item.variantName ? ' - '+item.variantName : ''}</td><td className="order-item-comment-cell">{item.notes || '—'}</td><td>{item.price.toFixed(2)}</td>
                  <td><div className="qty-stepper"><button type="button" className="qty-minus" title="تقليل الكمية" disabled={!linesEditable} onClick={e=>{e.stopPropagation();changeQty(item.uid,-1)}}><Minus/></button><b>{item.qty}</b><button type="button" className="qty-plus" title="زيادة الكمية" disabled={!linesEditable} onClick={e=>{e.stopPropagation();changeQty(item.uid,1)}}><Plus/></button></div></td>
                  <td>{(item.price*item.qty).toFixed(2)}</td>
                  <td><button type="button" title="تعديل الكمية" disabled={!linesEditable} onClick={e=>{e.stopPropagation();openQtyEditor(item.uid)}}><Pencil/></button><button type="button" title="مسح الصنف" disabled={!linesEditable} onClick={e=>{e.stopPropagation();removeItem(item.uid)}}><Trash2/></button></td>
                </tr>)}
                {liveWifiLines.map((line,index)=><tr key={'wifi-slice-'+line.index} className="wifi-order-item-row">
                  <td>{existingOrderItems.filter(item => !item.wifi_session_id).length + selected.length + index + 1}</td><td>{line.name}</td><td className="order-item-comment-cell">{line.notes}</td><td>{line.unitPrice.toFixed(2)}</td><td>{line.quantity}</td><td>{line.amount.toFixed(2)}</td><td>—</td>
                </tr>)}
              </tbody>
            </table>
            {!existingOrderItems.length && !selected.length && <div className="empty-order-items">اختر المنتجات من المربعات بالأسفل لإضافتها إلى الطلب</div>}
          </div>
          <div className="new-order-totals"><span>إجمالي الأصناف الجديدة <b>{total.toFixed(2)}</b></span><span>الخدمة <b>{selectedService.toFixed(2)}</b></span><span>الضريبة <b>{selectedTax.toFixed(2)}</b></span>{type==='صالة' && <span>الواي فاي <b>{wifiCharge.toFixed(2)}</b></span>}{type === 'دليفري' && <span>التوصيل <b>{(existingOrderId ? Number(existingOrder?.delivery_fee || 0) : deliveryFee).toFixed(2)}</b></span>}<strong>إجمالي الفاتورة <b>{(existingOrder ? existingOrder.total - storedWifiTotal + liveWifiTotal + total + selectedService + selectedTax : total + selectedService + selectedTax + (type === 'دليفري' ? deliveryFee : 0)).toFixed(2)} ج.م</b></strong></div>
        </section>

        <section className="new-order-products">
          <div className="reference-section-head"><div className="category-heading-with-check"><b>{categories.find(c=>c.id===category)?.name || 'الأصناف'}</b><label className="separate-item-check separate-category-check"><input type="checkbox" checked={separateNextItem} onChange={e=>setSeparateNextItem(e.target.checked)}/> إضافة كصنف مستقل</label></div><div className="search-box"><Search/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="ابحث عن صنف..."/></div></div>
          <div className="product-grid">
            {wifiSettings?.is_enabled && type==='صالة' && <button type="button" disabled={!canOpen(existingOrderId ? 'orders.edit' : 'orders.create') || wifiBusy} className={`product-card wifi-product-card ${wifiSession ? 'wifi-running' : ''}`} title={wifiSession ? 'الخدمة شغالة على الطاولة' : 'بدء جلسة واي فاي على الطاولة'} onClick={() => { if (wifiSession) { setSaveError('الخدمة شغالة على الطاولة — تابعها من قسم خدمة الواي فاي.'); return } void startWifi() }}>
              <span>واي فاي</span><b>{wifiSession ? formatWifiElapsed(wifiElapsed) : wifiTilePrice} <small>{wifiSession ? 'شغالة' : 'ج.م'}</small></b>
            </button>}
            {shown.map(p => <button key={p.id} disabled={!canOpen(existingOrderId ? 'orders.edit' : 'orders.create')} className={`product-card ${pending?.id === p.id ? 'active' : ''} ${lastAddedProductId === p.id ? 'just-added' : ''}`} onClick={() => handleProductClick(p)} onMouseEnter={e => { cancelGroupPopClose(); const rect = e.currentTarget.getBoundingClientRect(); setGroupPop({ id: p.id, top: Math.min(rect.bottom + 6, window.innerHeight - 360), left: Math.max(8, Math.min(rect.left, window.innerWidth - 640)) }) }} onMouseLeave={scheduleGroupPopClose}><span>{p.name}</span><b>{Number(p.base_price).toFixed(2)} <small>ج.م</small></b></button>)}</div>
          {groupPop && (() => { const hoveredProduct = products.find(product => product.id === groupPop.id); const hoveredVariants = variants.filter(variant => variant.product_id === groupPop.id); if (!hoveredProduct || !hoveredVariants.length) return null; const popColumns = Math.ceil(Math.sqrt(hoveredVariants.length)); const popRows = Math.ceil(hoveredVariants.length / popColumns); const popSide = Math.max(popColumns * 110 + (popColumns - 1) * 9 + 20, popRows * 110 + (popRows - 1) * 9 + 50); return <div className="product-group-pop" style={{ top: groupPop.top, left: groupPop.left, width: popSide, height: popSide }} onMouseEnter={cancelGroupPopClose} onMouseLeave={scheduleGroupPopClose}><b>{hoveredProduct.name}</b><div className="product-group-pop-grid" style={{ gridTemplateColumns: `repeat(${popColumns}, 110px)` }}>{hoveredVariants.map(variant => { const variantPrice = Number(variant.price_override ?? (Number(hoveredProduct.base_price) + Number(variant.price_delta))); return <button type="button" key={variant.id} className="product-group-pop-card" onClick={() => { add({ id: hoveredProduct.id, name: hoveredProduct.name, price: variantPrice, variantId: variant.id, variantName: variant.name }); setGroupPop(null) }}><span>{variant.name}</span><b>{variantPrice.toFixed(2)} <small>ج.م</small></b></button> })}</div></div> })()}
        </section>
      </main>

      <aside className="order-side panel reference-order-side">
        <section className="reference-side-section">
          <div className="reference-section-head"><b>بيانات الفاتورة</b><small>فاتورة جديدة</small></div>
          <div className="invoice-info-grid"><span>رقم الفاتورة</span><b>تلقائي</b><span>التاريخ</span><b>{formatDateValue(new Date())}</b><span>نوع الطلب</span><b>{type}</b></div>

          <div className="reference-type-switch">{['صالة','تيك أواي','دليفري'].map(t=><button key={t} className={type===t?'active':''} disabled={!!existingOrderId} onClick={()=>{if(t!==type&&!existingOrderId){setDeliveryFee(0);setDeliveryFeeDraft('0');setDeliveryFeeConfirmed(false)}setType(t as 'صالة' | 'تيك أواي' | 'دليفري');if(t==='دليفري'&&!deliveryCustomerReady&&!existingOrderId)setShowDeliveryCustomerModal(true)}}>{t}</button>)}</div>
        </section>
        <section className="reference-side-section">
          <div className="reference-section-head"><b>بيانات العميل</b><small>{type==='صالة'?'بيانات الطاولة':'توصيل'}</small></div>
          {type === 'صالة' && <div className="new-order-table-context">
            <small>رقم الطاولة</small>
            <strong>{tableId ? (tables.find(t => t.id === tableId)?.table_number ?? '—') : '—'}</strong>
          </div>}
          {type !== 'صالة' && <>
            <label><UserRound/> اسم العميل<input value={customer} onChange={e=>setCustomer(e.target.value)} placeholder="اسم العميل"/></label>
            <label><Phone/> رقم الهاتف<input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="رقم الهاتف"/></label>
            {type==='دليفري' && <label><MapPin/> العنوان<input value={address} onChange={e=>setAddress(e.target.value)} placeholder="عنوان التوصيل"/></label>}
          </>}
          {type==='صالة' && <label>الطاولة<select value={tableId} onChange={e=>setTableId(e.target.value)}><option value="">اختر الطاولة</option>{tables.map(t=><option key={t.id} value={t.id}>طاولة {t.table_number}{t.table_name ? ' - ' + t.table_name : ''}</option>)}</select></label>}
          {(wifiSettings?.is_enabled || wifiSession) && type==='صالة' && <section className="reference-side-section wifi-order-section">
            <div className="reference-section-head"><b>خدمة الواي فاي</b><small>{!wifiSession ? 'مش متشغلة على الطاولة' : wifiSession.status === 'running' ? 'الخدمة شغالة' : wifiSession.status === 'paused' ? 'الخدمة متوقفة مؤقتًا' : 'الخدمة متوقفة'}</small></div>
            {!wifiSession ? <div className="wifi-order-start">
              {wifiSettings?.billing_scope==='device' && <label>عدد الأجهزة<input type="text" inputMode="numeric" value={wifiDeviceCount} onChange={e=>setWifiDeviceCount(Math.max(1,Number(normalizeIntegerInput(e.target.value))||1))}/></label>}
              <button type="button" disabled={wifiBusy || !tableId} onClick={()=>void startWifi()}><Wifi size={15}/>{wifiBusy?'جارٍ التشغيل...':'بدء جلسة واي فاي'}</button>
              {!!wifiTiers.length && <small className="wifi-order-free">{wifiTiers.map((tier,index)=>'شريحة '+(index+1)+': '+tier.from_minute+'–'+(tier.to_minute===null?'مفتوحة':tier.to_minute)+' دقيقة').join(' · ')}</small>}
            </div> : <div className="wifi-order-running">
              <div><small>الوقت المستهلك</small><b>{formatWifiElapsed(wifiElapsed)}</b></div>
              <div><small>بداية الجلسة</small><b>{formatWifiClock(wifiSession.started_at)}</b></div>
              {wifiSession.status==='paused' && <div><small>متوقفة مؤقتًا من</small><b>{formatWifiClock(wifiSession.paused_at || wifiSession.started_at)}</b></div>}
              {wifiSession.billing_scope==='device' && <label>عدد الأجهزة<input type="text" inputMode="numeric" value={wifiDeviceCount} onChange={e=>void changeWifiDevices(Number(normalizeIntegerInput(e.target.value))||1)}/></label>}
              <strong>{wifiCharge.toFixed(2)} ج.م</strong>
              {wifiSession.status==='running' && <button type="button" className="wifi-pause-btn" disabled={wifiBusy} onClick={()=>void pauseWifi()}>{wifiBusy?'جارٍ الإيقاف...':'إيقاف مؤقت'}</button>}
              {wifiSession.status==='paused' && <button type="button" className="wifi-resume-btn" disabled={wifiBusy} onClick={()=>void resumeWifi()}>{wifiBusy?'جارٍ التشغيل...':'تشغيل تاني'}</button>}
              {(wifiSession.status==='running' || wifiSession.status==='paused') && <button type="button" className="wifi-stop-btn" disabled={wifiBusy} onClick={()=>void stopWifi()}>{wifiBusy?'جارٍ الإيقاف...':'إيقاف الخدمة'}</button>}
            </div>}
            {wifiSettings?.charging_mode==='free' && <small className="wifi-order-free">الخدمة مجانية حسب إعدادات الإدارة</small>}
          </section>}
        </section>
        <section className="reference-side-section reference-categories">
          <div className="reference-section-head"><b>الأقسام</b><small>{categories.length} أقسام</small></div>
          <div className="reference-category-grid">{categories.map(item=><button key={item.id} className={category===item.id?'active':''} onClick={()=>setCategory(item.id)}>{item.name}<small>{products.filter(p=>p.category_id===item.id).length}</small></button>)}</div>
        </section>
      </aside>
    </div>
      {showDeliveryFeeDialog && type === 'دليفري' && !existingOrderId && <div className="pos-dialog-backdrop" onClick={()=>{if(!saving)setShowDeliveryFeeDialog(false)}}>
        <div className="pos-action-dialog delivery-fee-dialog" dir="rtl" onClick={e=>e.stopPropagation()}>
          <h2>تحديد قيمة التوصيل</h2>
          <p>اكتب قيمة التوصيل للأوردر بالجنيه.</p>
          <label>قيمة التوصيل (ج.م)<input type="text" inputMode="decimal" value={deliveryFeeDraft} onChange={e=>setDeliveryFeeDraft(normalizeAmountInput(e.target.value))} placeholder="0.00"/></label>
          <div className="pos-dialog-actions">
            <button type="button" onClick={()=>setShowDeliveryFeeDialog(false)}>رجوع للأوردر</button>
            <button type="button" className="primary-btn" disabled={!canOpen(existingOrderId ? 'orders.edit' : 'orders.create')} onClick={()=>{const amount=Number(deliveryFeeDraft);if(!Number.isFinite(amount)||amount<0){setSaveError('قيمة التوصيل لازم تكون رقم صحيح أو صفر.');return}setSaveError('');setDeliveryFee(amount);setDeliveryFeeConfirmed(true);setShowDeliveryFeeDialog(false);void saveOrder(false,amount)}}>تأكيد وحفظ الأوردر</button>
          </div>
        </div>
      </div>}
      {showStockConfirm && <div className="pos-dialog-backdrop" onClick={()=>{if(!saving)setShowStockConfirm(false)}}>
        <div className="pos-action-dialog stock-shortage-dialog" dir="rtl" onClick={e=>e.stopPropagation()}>
          <h2>فيه خامات ناقصة في المخزن</h2>
          <p>راجع الخامات الناقصة. لو موافق تكمل الأوردر بدونها، النظام هيخصم باقي خامات الوصفة المتوفرة فقط.</p>
          <div className="stock-shortage-list">
            {stockMissing.map((item,index)=><div key={item.product_id+'-'+item.inventory_item_id+'-'+index}>
              <b>{products.find(p=>p.id===item.product_id)?.name || 'المنتج'} — {item.ingredient_name}</b>
              <small>{item.reason==='not_linked'?'الخامة غير مربوطة بصنف في المخزن':item.reason==='unit_mismatch'?'وحدة الوصفة غير متوافقة مع وحدة المخزن':'إجمالي المطلوب '+Number(item.total_required ?? item.required ?? 0).toLocaleString('en-US')+' '+(item.unit||'')+' — المتاح '+Number(item.available||0).toLocaleString('en-US')+' '+(item.unit||'')}</small>
            </div>)}
          </div>
          <div className="pos-dialog-actions">
            <button type="button" onClick={()=>setShowStockConfirm(false)} disabled={saving}>رجوع لمراجعة الأوردر</button>
            <button type="button" className="primary-btn" onClick={()=>{setShowStockConfirm(false);void saveOrder(true)}} disabled={saving || !canOpen(existingOrderId ? 'orders.edit' : 'orders.create')}>حفظ الأوردر بدون الخامات الناقصة</button>
          </div>
        </div>
      </div>}
      {showCancelOrderConfirm && <div className="pos-dialog-backdrop cancel-confirm-backdrop" onClick={()=>setShowCancelOrderConfirm(false)}>
        <div className="pos-action-dialog cancel-new-order-dialog" dir="rtl" onClick={e=>e.stopPropagation()}>
          <h2>تأكيد التراجع عن الأوردر</h2>
          <p>{existingOrderId ? 'هيتم إلغاء الأصناف الجديدة اللي لسه ما اتحفظتش فقط، والأوردر الأصلي هيفضل زي ما هو.' : 'هيتم إلغاء الأوردر الحالي والخروج من شاشة الإضافة. لو كنت حفظت بيانات عميل الدليفري، هتفضل محفوظة.'}</p>
          <div className="pos-dialog-actions">
            <button type="button" onClick={()=>setShowCancelOrderConfirm(false)}>استكمال الأوردر</button>
            <button type="button" className="primary-btn" onClick={confirmCancelOrder}>تأكيد التراجع والخروج</button>
          </div>
        </div>
      </div>}

            {showDeliveryCustomerModal && type === 'دليفري' && !existingOrderId && <div className="pos-dialog-backdrop delivery-customer-backdrop">
        <div className="pos-action-dialog delivery-customer-dialog" dir="rtl" onClick={e=>e.stopPropagation()}>
          <h2>بيانات عميل الدليفري</h2>
          <p className="delivery-customer-required-note">الاسم ورقم الموبايل والعنوان الأساسي مطلوبين، وباقي البيانات اختيارية.</p>
          <fieldset className="delivery-customer-form" disabled={deliveryCustomerReady} style={{border:0,padding:0,margin:0,minWidth:0,width:"100%"}}>
            <label>رقم الموبايل الأساسي *<input value={phone} onChange={e=>{if(customerId){setCustomer('');setLandline('');setSecondaryPhone('');clearAddressFields();setCustomerId('');setCustomerAddressId('');setCustomerAddresses([])}setPhone(e.target.value);setDeliveryCustomerReady(false)}} placeholder="اكتب رقم الموبايل للبحث أو التسجيل" inputMode="tel"/></label>
            {customerLookupLoading && <small>جاري البحث عن العملاء...</small>}
            {customerMatches.length > 0 && <div className="delivery-customer-matches">
              <b>أرقام مسجلة مطابقة</b>
              {customerMatches.map(row=><button type="button" key={row.id} onClick={()=>void chooseSavedCustomer(row)}>{row.phone} — {row.name}</button>)}
            </div>}
            <label>اسم العميل *<input value={customer} onChange={e=>setCustomer(e.target.value)} placeholder="اسم العميل"/></label>
            <label>رقم أرضي (اختياري)<input value={landline} onChange={e=>setLandline(e.target.value)} placeholder="رقم التليفون الأرضي" inputMode="tel"/></label>
            <label>رقم موبايل إضافي (اختياري)<input value={secondaryPhone} onChange={e=>setSecondaryPhone(e.target.value)} placeholder="رقم إضافي" inputMode="tel"/></label>
            {customerAddresses.length > 0 && !addingAddress && <label>العنوان المحفوظ<select value={customerAddressId} onChange={e=>chooseSavedAddress(e.target.value)}><option value="">اختار العنوان للمتابعة مباشرة</option>{customerAddresses.map(item=><option key={item.id} value={item.id}>{item.label} — {item.address_line}</option>)}</select></label>}
            {customerId && customerAddresses.length > 0 && <button type="button" className="delivery-add-address" onClick={()=>{setAddingAddress(true);setCustomerAddressId('');clearAddressFields()}}>＋ إضافة عنوان جديد</button>}
            <label>العنوان الأساسي *<textarea value={address} onChange={e=>setAddress(e.target.value)} placeholder="اكتب العنوان كاملًا" rows={2}/></label>
            <div className="delivery-address-grid">
              <label>المحافظة<input value={governorate} onChange={e=>setGovernorate(e.target.value)} placeholder="المحافظة"/></label>
              <label>المدينة / المنطقة<input value={city} onChange={e=>setCity(e.target.value)} placeholder="المدينة أو المنطقة"/></label>
              <label>الشارع<input value={street} onChange={e=>setStreet(e.target.value)} placeholder="اسم الشارع"/></label>
              <label>رقم العمارة<input value={buildingNumber} onChange={e=>setBuildingNumber(e.target.value)} placeholder="رقم العمارة"/></label>
              <label>رقم الشقة<input value={apartmentNumber} onChange={e=>setApartmentNumber(e.target.value)} placeholder="رقم الشقة"/></label>
              <label>الدور<input value={floor} onChange={e=>setFloor(e.target.value)} placeholder="الدور"/></label>
            </div>
            <label>علامة مميزة (اختياري)<input value={landmark} onChange={e=>setLandmark(e.target.value)} placeholder="بجوار مسجد / محل معروف"/></label>
            <label>ملاحظات للسائق (اختياري)<textarea value={deliveryNotes} onChange={e=>setDeliveryNotes(e.target.value)} placeholder="أي تعليمات للتوصيل" rows={2}/></label>
          </fieldset>
          {customerError && <p className="form-error">{customerError}</p>}
          <div className="pos-dialog-actions">
            <button type="button" onClick={requestCancelOrder} disabled={customerSaveLoading}>تراجع عن الأوردر</button>
            {!deliveryCustomerReady && <button type="button" className="primary-btn" onClick={()=>void saveDeliveryCustomer()} disabled={customerSaveLoading}>{customerSaveLoading?'جارٍ الحفظ...':'حفظ البيانات'}</button>}
          </div>
          {deliveryCustomerReady && <button type="button" className="primary-btn delivery-start-order-btn" onClick={startDeliveryOrder}>ابدأ عمل الأوردر</button>}
        </div>
      </div>}

      {qtyEditUid !== null && (() => {
        const line = selected.find(item => item.uid === qtyEditUid)
        if (!line) return null
        return <div className="pos-dialog-backdrop" onClick={closeQtyEditor}><div className="pos-action-dialog qty-edit-dialog" dir="rtl" onClick={e=>e.stopPropagation()}>
          <h2>تعديل كمية الصنف</h2>
          <p className="qty-edit-line">{line.name}{line.variantName ? ' - ' + line.variantName : ''}<small>الكمية الحالية {line.qty} · سعر الوحدة {line.price.toFixed(2)} ج.م</small></p>
          <label>الكمية الجديدة<input type="text" inputMode="numeric" autoFocus value={qtyEditDraft} onFocus={e=>e.currentTarget.select()} onChange={e=>setQtyEditDraft(normalizeIntegerInput(e.target.value))} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();applyQtyEdit()}}} placeholder="اكتب الكمية الجديدة"/></label>
          <small className="qty-edit-hint">لو كتبت صفر أو سبت الخانة فاضية، هنسألك قبل ما نمسح الصنف.</small>
          <div className="pos-dialog-actions"><button type="button" onClick={closeQtyEditor}>رجوع</button><button type="button" className="primary-btn" onClick={applyQtyEdit} disabled={!linesEditable}>تطبيق الكمية</button></div>
        </div></div>
      })()}

      {qtyRemoveUid && (() => {
        const line = selected.find(item => item.uid === qtyRemoveUid)
        if (!line) return null
        return <div className="pos-dialog-backdrop" onClick={()=>setQtyRemoveUid(null)}><div className="pos-action-dialog qty-remove-dialog" dir="rtl" onClick={e=>e.stopPropagation()}>
          <h2>مسح الصنف من الطلب</h2>
          <p className="qty-edit-line">{line.name}{line.variantName ? ' - ' + line.variantName : ''}<small>الكمية بقت صفر. لو كملت، الصنف هيتمسح من الطلب وتقدر تضيفه تاني في أي وقت.</small></p>
          <div className="pos-dialog-actions"><button type="button" onClick={()=>setQtyRemoveUid(null)}>رجوع</button><button type="button" className="danger-btn" onClick={confirmRemoveLine}>مسح الصنف</button></div>
        </div></div>
      })()}

      {commentTarget && <div className="pos-dialog-backdrop" onClick={()=>{if(!commentSaving)setCommentTarget(null)}}><div className="pos-action-dialog item-comment-dialog" onClick={e=>e.stopPropagation()}>
        <h2>تعليق على الصنف</h2>
        <textarea autoFocus tabIndex={0} value={itemComment} onChange={e=>setItemComment(e.target.value)} onInput={e=>setItemComment(e.currentTarget.value)} onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} placeholder="اكتب تعليق الصنف..." rows={4}/>
        <div className="pos-dialog-actions"><button onClick={()=>setCommentTarget(null)} disabled={commentSaving}>إلغاء</button><button className="primary-btn" onClick={()=>void saveItemComment()} disabled={commentSaving || !canOpen('orders.comment')}>{commentSaving?'جارٍ الحفظ...':'حفظ التعليق'}</button></div>
      </div></div>}

  </div>
}
