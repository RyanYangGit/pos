/** Leading zeros carry no meaning: 002213011729 (UPC-A) and 0002213011729 (EAN-13) are one barcode. */
export function barcodeKey(code: string): string {
  return code.trim().replace(/^0+/, '')
}

export function eanCheckDigit(body: string): string {
  const sum = [...body].reverse().reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 3 : 1), 0)
  return String((10 - (sum % 10)) % 10)
}

/** Excel drops leading zeros from numbers. Puts them back when the digits form a valid EAN-13. */
export function restoreEan13(code: string): string {
  const c = code.trim()
  return /^\d{10,12}$/.test(c) && eanCheckDigit(c.slice(0, -1)) === c.slice(-1) ? c.padStart(13, '0') : c
}

/**
 * Finds the item an imported row refers to: by barcode, then by its in-house code. An in-house code
 * is the EAN-13 without leading zeros and check digit (221301632 for 0002213016328).
 */
export function findByCodes<T extends { barcode: string | null }>(
  items: T[], barcode: string, selfCode?: string | null,
): T | undefined {
  const codes = [barcode, selfCode ?? ''].filter(Boolean).map(barcodeKey)
  const keys = [...codes, ...codes.filter(c => /^\d{9}$/.test(c)).map(c => c + eanCheckDigit(c))]
  for (const key of keys) {
    const found = key && items.find(p => p.barcode && barcodeKey(p.barcode) === key)
    if (found) return found
  }
  return undefined
}
