export interface Promo {
  promoBuy?: number | null
  promoFree?: number | null
}

export function promoLabel(p: Promo): string {
  return p.promoBuy && p.promoFree ? `買 ${p.promoBuy} 送 ${p.promoFree}` : ''
}

/** Free units within `quantity`, which counts everything handed over (buy 5 get 1: 6 → 1, 12 → 2). */
export function promoFreeCount(p: Promo, quantity: number): number {
  if (!p.promoBuy || !p.promoFree) return 0
  const set = p.promoBuy + p.promoFree
  return Math.floor(quantity / set) * p.promoFree + Math.max(0, (quantity % set) - p.promoBuy)
}

/** Free units the customer has earned but that are not in the cart yet. */
export function promoUnclaimed(p: Promo, quantity: number): number {
  if (!p.promoBuy || !p.promoFree) return 0
  const set = p.promoBuy + p.promoFree
  const rest = quantity % set
  return rest >= p.promoBuy ? set - rest : 0
}

/** Free units on a saved order line: units that were handed over but not charged. */
export function lineFreeCount(line: { unitPrice: number; quantity: number; subtotal: number }): number {
  return line.unitPrice > 0 ? line.quantity - line.subtotal / line.unitPrice : 0
}
