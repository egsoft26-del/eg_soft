// تنقّل بأسهم الكيبورد بين صفوف أي جدول ظاهر على الشاشة (أوردرات الصالة/التيك أواي/الدليفري/الكل،
// الخامات، حركة المخزن، وأي قائمة مبنية كصفوف). الأسهم بتتحرك بالاختيار، وإنتر بتفتح الصف المختار
// بنفس تأثير الكليك عليه. الماوس شغال زي ما هو.
const ROW_SELECTED = 'kbd-row-selected'

const isEditable = (el: EventTarget | null) => {
  const node = el as HTMLElement | null
  if (!node || !node.tagName) return false
  const tag = node.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || node.isContentEditable === true
}

const isVisible = (el: HTMLElement) => el.offsetParent !== null && el.getClientRects().length > 0

// أي نافذة حوار مفتوحة: أسهم الكيبورد فيها للكلام في الحقول، مش للتنقل بين صفوف الجدول اللي وراها.
const dialogOpen = () => !!document.querySelector('.pos-dialog-backdrop, .app-dialog-backdrop, [role="dialog"]')

const rowsOf = (table: HTMLTableElement): HTMLTableRowElement[] =>
  Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody > tr')).filter(row => isVisible(row) && row.querySelectorAll('td').length > 0)

const visibleTables = (): HTMLTableElement[] =>
  Array.from(document.querySelectorAll('table')).filter(table => isVisible(table) && rowsOf(table).length > 0)

let activeTable: HTMLTableElement | null = null
let activeRow: HTMLTableRowElement | null = null

const clearSelection = () => {
  document.querySelectorAll('.' + ROW_SELECTED).forEach(row => row.classList.remove(ROW_SELECTED))
}

const selectRow = (row: HTMLTableRowElement | null, scroll = true) => {
  clearSelection()
  activeRow = row
  if (!row) return
  row.classList.add(ROW_SELECTED)
  if (scroll) row.scrollIntoView({ block: 'nearest' })
}

export const installRowKeyboardNav = () => {
  const onPointer = (event: Event) => {
    const target = event.target as HTMLElement | null
    const row = target?.closest?.('tbody > tr') as HTMLTableRowElement | null
    const table = row?.closest('table') as HTMLTableElement | null
    if (!row || !table) return
    activeTable = table
    selectRow(row, false)
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return
    if (isEditable(event.target) || dialogOpen()) return
    const tables = visibleTables()
    if (!tables.length) return
    let table = activeTable && tables.includes(activeTable) ? activeTable : null
    // الجدول اللي فيه صف مختار من الكليك هو المقصود، وإلا أول جدول ظاهر.
    if (!table) table = tables.find(item => item.querySelector('.' + ROW_SELECTED)) || tables[0]
    const rows = rowsOf(table)
    if (!rows.length) return
    activeTable = table
    let index = activeRow && rows.includes(activeRow) ? rows.indexOf(activeRow) : rows.findIndex(row => row.classList.contains(ROW_SELECTED))
    if (event.key === 'Enter') {
      if (index < 0) return
      event.preventDefault()
      rows[index].click()
      return
    }
    event.preventDefault()
    const previous = index
    if (index < 0) index = event.key === 'ArrowDown' ? 0 : rows.length - 1
    else index = Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
    selectRow(rows[index])
    // الصف المختار بيتفتح على طول زي الكليك عليه: تفاصيل الأوردر في الشاشة تتحدث مع حركة السهم.
    if (index !== previous) rows[index].click()
  }

  document.addEventListener('pointerdown', onPointer, true)
  document.addEventListener('keydown', onKey)
  return () => {
    document.removeEventListener('pointerdown', onPointer, true)
    document.removeEventListener('keydown', onKey)
    clearSelection()
    activeTable = null
    activeRow = null
  }
}
