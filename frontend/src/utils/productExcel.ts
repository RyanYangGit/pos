import type { WorkBook } from 'xlsx'
import { restoreEan13 } from './barcode'

export const SAMPLE_PRODUCT_NAME = '範例商品'

export interface ImportRow {
  name: string
  price: number
  stock: number | null
  barcode: string | null
  selfCode: string | null  // in-house code, when the full barcode is on the line below
  category: string | null
  vendor: string | null
  image: Blob | null
}

export interface ParsedProducts {
  rows: ImportRow[]
  warnings: string[]
}

/** Read the first sheet of a product workbook, including pictures placed on product rows. */
export async function parseProductExcel(data: Uint8Array): Promise<ParsedProducts> {
  const XLSX = await import('xlsx')
  // bookFiles exposes the raw zip entries, which is where the pictures live
  const wb = XLSX.read(data, { type: 'array', bookFiles: true })
  const ws = wb.Sheets[wb.SheetNames[0]!]!
  const table: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: true })
  if (table.length < 2) throw new Error('Excel 無資料')
  const firstRow = XLSX.utils.decode_range(ws['!ref']!).s.r

  const header = table[0]!.map(h => String(h).trim())
  const col = (label: string) => header.findIndex(h => h.includes(label))
  const cols = {
    name: col('品名'), price: col('價格'), stock: col('庫存'),
    barcode: col('條碼'), category: col('分類'), vendor: col('廠商'),
  }
  if (cols.name < 0 || cols.price < 0) throw new Error('找不到「品名」或「價格」欄位')

  const images = extractRowImages(wb)
  const rows: ImportRow[] = []
  const unnamed: number[] = []
  const badPrice: number[] = []
  let previousLine = -1 // table line of the last product read

  for (let i = 1; i < table.length; i++) {
    const row = table[i]!
    const sheetRow = firstRow + i
    const text = (c: number) => (c >= 0 ? String(row[c] ?? '').trim() : '')
    const name = text(cols.name)
    const image = images.byRow.get(sheetRow) ?? null
    const previous = rows[rows.length - 1]
    // A line with nothing but a barcode belongs to the product above: that line holds the
    // in-house code, this one the full barcode
    if (!name && text(cols.barcode) && previous && previousLine === i - 1
      && row.every((v, c) => c === cols.barcode || String(v).trim() === '')) {
      previous.selfCode = previous.barcode
      previous.barcode = restoreEan13(text(cols.barcode))
      previous.image ??= image
      images.byRow.delete(sheetRow)
      continue
    }
    if (!name) {
      if (row.some(v => String(v).trim() !== '')) unnamed.push(sheetRow + 1)
      continue
    }
    if (name.startsWith(SAMPLE_PRODUCT_NAME)) continue

    const price = Number(text(cols.price))
    if (text(cols.price) === '' || !Number.isFinite(price)) badPrice.push(sheetRow + 1)
    const stock = Number(text(cols.stock))
    rows.push({
      name,
      price: Math.round(price) || 0,
      // blank means unlimited; 0 is a real quantity
      stock: text(cols.stock) === '' || !Number.isFinite(stock) ? null : Math.round(stock),
      barcode: restoreEan13(text(cols.barcode)) || null,
      selfCode: null,
      category: text(cols.category) || null,
      vendor: text(cols.vendor) || null,
      image,
    })
    previousLine = i
    images.byRow.delete(sheetRow)
  }

  const warnings: string[] = []
  if (unnamed.length) warnings.push(`第 ${unnamed.join('、')} 列沒有品名，不會匯入`)
  if (badPrice.length) warnings.push(`第 ${badPrice.join('、')} 列的價格不是數字，會以 0 元匯入`)
  const otherSheets = wb.SheetNames.slice(1).filter(n => wb.Sheets[n]?.['!ref'])
  if (otherSheets.length) {
    warnings.push(`只會匯入第一個工作表「${wb.SheetNames[0]}」，不含：${otherSheets.join('、')}`)
  }
  const unplaced = images.unplaced + images.byRow.size
  if (unplaced) warnings.push(`有 ${unplaced} 張圖片對不到商品，不會匯入`)
  return { rows, warnings }
}

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
}
const EMU_PER_POINT = 12700

function tags(node: Document | Element, localName: string): Element[] {
  return Array.from(node.getElementsByTagNameNS('*', localName))
}

function attr(el: Element, localName: string): string | null {
  return Array.from(el.attributes).find(a => a.localName === localName)?.value ?? null
}

/** Pictures float over the grid in .xlsx; assign each one to the row it covers the most. */
function extractRowImages(wb: WorkBook): { byRow: Map<number, Blob>; unplaced: number } {
  const byRow = new Map<number, Blob>()
  let unplaced = 0
  const files = (wb as any).files as Record<string, { content: Uint8Array }> | undefined
  if (!files) return { byRow, unplaced } // .xls / .csv

  const xml = (path: string): Document | null => {
    const f = files[path]
    if (!f) return null
    return new DOMParser().parseFromString(new TextDecoder().decode(new Uint8Array(f.content)), 'application/xml')
  }
  const relations = (path: string): Map<string, { type: string; target: string }> => {
    const slash = path.lastIndexOf('/')
    const doc = xml(`${path.slice(0, slash)}/_rels/${path.slice(slash + 1)}.rels`)
    return new Map((doc ? tags(doc, 'Relationship') : []).map(r => [r.getAttribute('Id')!, {
      type: r.getAttribute('Type') ?? '',
      target: new URL(r.getAttribute('Target')!, `http://x/${path}`).pathname.slice(1),
    }]))
  }

  const firstSheet = tags(xml('xl/workbook.xml') ?? new Document(), 'sheet')[0]
  const sheetPath = firstSheet && relations('xl/workbook.xml').get(attr(firstSheet, 'id') ?? '')?.target
  const sheet = sheetPath ? xml(sheetPath) : null
  if (!sheetPath || !sheet) return { byRow, unplaced }

  const defaultHeight = Number(tags(sheet, 'sheetFormatPr')[0]?.getAttribute('defaultRowHeight')) || 15
  const heights = new Map(tags(sheet, 'row')
    .filter(r => r.hasAttribute('ht'))
    .map(r => [Number(r.getAttribute('r')) - 1, Number(r.getAttribute('ht'))]))
  const rowHeight = (r: number) => (heights.get(r) ?? defaultHeight) * EMU_PER_POINT

  for (const rel of relations(sheetPath).values()) {
    const drawing = rel.type.endsWith('/drawing') ? xml(rel.target) : null
    if (!drawing) continue
    const drawingRels = relations(rel.target)

    for (const anchor of [...tags(drawing, 'twoCellAnchor'), ...tags(drawing, 'oneCellAnchor')]) {
      const blip = tags(anchor, 'blip')[0]
      if (!blip) continue // shape or chart
      const path = drawingRels.get(attr(blip, 'embed') ?? '')?.target ?? ''
      const mime = MIME[path.split('.').pop()!.toLowerCase()]
      const file = files[path]
      const row = anchorRow(anchor, rowHeight)
      if (!file || !mime || byRow.has(row)) {
        unplaced++
        continue
      }
      byRow.set(row, new Blob([new Uint8Array(file.content)], { type: mime }))
    }
  }
  return { byRow, unplaced }
}

function anchorRow(anchor: Element, rowHeight: (r: number) => number): number {
  const point = (name: string) => {
    const el = tags(anchor, name)[0]
    return el && {
      row: Number(tags(el, 'row')[0]?.textContent),
      offset: Number(tags(el, 'rowOff')[0]?.textContent) || 0,
    }
  }
  const from = point('from')!
  const to = point('to')
  let remaining = to
    ? to.offset - from.offset
    : Number(tags(anchor, 'ext')[0]?.getAttribute('cy')) || 0
  if (to) for (let r = from.row; r < to.row; r++) remaining += rowHeight(r)

  let best = from.row
  let bestCover = -1
  let offset = from.offset
  for (let r = from.row; remaining > 0; r++) {
    const cover = Math.min(remaining, Math.max(0, rowHeight(r) - offset))
    if (cover > bestCover) {
      best = r
      bestCover = cover
    }
    remaining -= cover
    offset = 0
    if (r - from.row > 1000) break
  }
  return best
}
