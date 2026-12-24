import type { OrderItem } from '@/db/schemas/order'

export const DISCOUNT_NAME = '優惠折扣'

/**
 * Money off written in the note: "-100" or "熟客-100" → 100, several add up. Digits joined to other
 * digits or letters (phone numbers, dates, model numbers, percentages) are not a discount.
 */
export function noteDiscount(note: string): number {
  const text = note.normalize('NFKC').replace(/[−–—ー]/g, '-').replace(/(\d),(?=\d{3})/g, '$1')
  let total = 0
  for (const m of text.matchAll(/(^|[^\dA-Za-z\-])-\s*(\d{1,6})(?![\dA-Za-z\-/:.%])/g)) total += Number(m[2])
  return total
}

/**
 * Order lines for a discount, so an order's lines still add up to its total. One line per vendor,
 * split by what each vendor's products came to. They hold no product and count no units.
 */
export function discountLines(items: OrderItem[], discount: number): OrderItem[] {
  const vendors = new Map<string | null, { name: string | null; amount: number }>()
  for (const i of items) {
    const id = i.vendorId ?? null
    const v = vendors.get(id) ?? { name: i.vendorName ?? null, amount: 0 }
    v.amount += i.subtotal
    vendors.set(id, v)
  }
  let amountLeft = [...vendors.values()].reduce((s, v) => s + v.amount, 0)
  let left = Math.min(discount, amountLeft)
  const lines: OrderItem[] = []
  for (const [vendorId, v] of vendors) {
    // Share of what is left, so rounding never loses a dollar
    const share = amountLeft > 0 ? Math.round((left * v.amount) / amountLeft) : 0
    amountLeft -= v.amount
    left -= share
    if (share > 0) {
      lines.push({ productId: '', productName: DISCOUNT_NAME, unitPrice: 0, quantity: 0, subtotal: -share, vendorId, vendorName: v.name })
    }
  }
  return lines
}
