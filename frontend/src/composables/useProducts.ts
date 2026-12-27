import { barcodeKey, findByCodes } from '@/utils/barcode'
import { ref, onMounted, onUnmounted } from 'vue'
import { getDatabase } from '@/db'
import { authHeaders } from '@/utils/token'
import type { ProductDoc } from '@/db/schemas/product'
import type { OrderDoc } from '@/db/schemas/order'
import { generateId } from '@/utils/id'
import { compressImage, uploadProductImage } from '@/utils/productImages'
import { createRefresher } from '@/utils/refresher'

const refresher = createRefresher(5 * 60_000)

export function useProducts() {
  const products = ref<ProductDoc[]>([])
  let unsub: (() => void) | null = null
  let syncTimer: ReturnType<typeof setInterval> | null = null

  function loadLocal() {
    const db = getDatabase()
    const sub = db.products.find().$.subscribe((docs: any[]) => {
      products.value = docs.map((d: any) => d.toJSON() as ProductDoc)
    })
    unsub = () => sub.unsubscribe()
  }

  // Pull from server → overwrite local DB
  async function pullFromServer() {
    try {
      const res = await fetch('/api/products', { headers: authHeaders() })
      if (!res.ok) return
      const data = await res.json()
      const db = getDatabase()
      // The server has not deducted sales that are still waiting to upload
      const waiting = new Map<string, number>()
      for (const o of (await db.orders.find().exec()) as OrderDoc[]) {
        if (o.syncedAt || !o.deductStock) continue
        for (const i of o.items) waiting.set(i.productId, (waiting.get(i.productId) ?? 0) + i.quantity)
      }
      await db.products.replaceAll(data.map((p: any) => ({
        id: p.id,
        name: p.name,
        price: p.price,
        stock: p.stock === null ? null : p.stock - (waiting.get(p.id) ?? 0),
        barcode: p.barcode,
        categoryId: p.category_id,
        vendorId: p.vendor_id ?? null,
        imageId: p.image_id ?? null,
        promoBuy: p.promo_buy ?? null,
        promoFree: p.promo_free ?? null,
        soldCount: p.sold_count ?? 0,
        isActive: p.is_active,
        sortOrder: p.sort_order ?? 0,
        createdAt: 0,
        updatedAt: Date.now(),
      })))
    } catch { /* offline — use local data */ }
  }

  onMounted(async () => {
    loadLocal()
    await refresher.now(pullFromServer)
    syncTimer = refresher.start(pullFromServer)
  })

  onUnmounted(() => {
    unsub?.()
    if (syncTimer) clearInterval(syncTimer)
  })

  function getActiveProducts(categoryId?: string | null) {
    if (!categoryId) return products.value.filter(p => p.isActive)
    return products.value.filter(p => p.isActive && p.categoryId === categoryId)
  }

  /** Returns the server id, or null when the server did not save it. */
  async function addProduct(data: Omit<ProductDoc, 'id' | 'createdAt' | 'updatedAt'>): Promise<string | null> {
    const db = getDatabase()
    const id = generateId()
    // Write local
    await db.products.insert({
      ...data, id,
      createdAt: Date.now(), updatedAt: Date.now(),
    })
    // Push to server
    try {
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          name: data.name, price: data.price,
          stock: data.stock ?? null, barcode: data.barcode ?? null,
          category_id: data.categoryId,
          vendor_id: data.vendorId ?? null,
          promo_buy: data.promoBuy ?? null,
          promo_free: data.promoFree ?? null,
          is_active: data.isActive ?? true,
          sort_order: data.sortOrder ?? 0,
        }),
      })
      if (!res.ok) return null
      const saved = await res.json()
      await pullFromServer()
      return saved.id
    } catch { return null /* offline */ }
  }

  /** Returns whether the server saved the change. */
  async function updateProduct(id: string, data: Partial<ProductDoc>): Promise<boolean> {
    const db = getDatabase()
    const doc = await db.products.findOne(id).exec()
    if (doc) await doc.patch({ ...data, updatedAt: Date.now() })
    // Push to server
    try {
      const body: any = {}
      if (data.name !== undefined) body.name = data.name
      if (data.price !== undefined) body.price = data.price
      if ('stock' in data) body.stock = data.stock
      if ('barcode' in data) body.barcode = data.barcode
      if (data.categoryId !== undefined) body.category_id = data.categoryId
      if ('vendorId' in data) body.vendor_id = data.vendorId ?? null
      if ('promoBuy' in data) {
        body.promo_buy = data.promoBuy ?? null
        body.promo_free = data.promoFree ?? null
      }
      if (data.isActive !== undefined) body.is_active = data.isActive
      if (data.sortOrder !== undefined) body.sort_order = data.sortOrder
      const res = await fetch(`/api/products/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(body),
      })
      return res.ok
    } catch { return false /* offline */ }
  }

  async function deleteProduct(id: string) {
    const db = getDatabase()
    const doc = await db.products.findOne(id).exec()
    if (doc) await doc.remove()
    try {
      await fetch(`/api/products/${id}`, {
        method: 'DELETE', headers: authHeaders(),
      })
    } catch { /* offline */ }
  }

  async function toggleProduct(id: string) {
    const prod = products.value.find(p => p.id === id)
    if (!prod) return
    await updateProduct(id, { isActive: !prod.isActive })
  }

  function findByBarcode(code: string): ProductDoc | undefined {
    const key = barcodeKey(code)
    return products.value.find(p => p.barcode && barcodeKey(p.barcode) === key && p.isActive)
  }

  /** Active products whose barcode or name contains the text; barcodes ending with it come first. */
  function searchProducts(text: string): ProductDoc[] {
    const q = text.toLowerCase()
    const endsWith = (p: ProductDoc) => p.barcode?.toLowerCase().endsWith(q) ? 0 : 1
    return products.value
      .filter(p => p.isActive && (p.barcode?.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)))
      .sort((a, b) => endsWith(a) - endsWith(b))
  }

  async function importProducts(rows: Array<{
    name: string; price: number; stock: number | null
    barcode: string | null; selfCode?: string | null; categoryId: string
    vendorId?: string  // set only when the row names a vendor
    image?: Blob | null
  }>, options: {
    fallbackVendorId?: string | null
    imagesOnlyForExisting?: boolean  // leave price, stock etc. of existing products alone
    onProgress?: (done: number) => void
  } = {}) {
    let created = 0
    let updated = 0
    let images = 0
    const failed: string[] = []       // product not saved
    const failedImages: string[] = [] // product saved, picture not
    for (const [i, row] of rows.entries()) {
      const existing = row.barcode
        ? findByCodes(products.value, row.barcode, row.selfCode)
        : products.value.find(p => p.name === row.name)
      let id: string | null
      if (existing && options.imagesOnlyForExisting) {
        id = existing.id
      } else if (existing) {
        const ok = await updateProduct(existing.id, {
          name: row.name, price: row.price,
          stock: row.stock, barcode: row.barcode,
          ...(row.vendorId !== undefined ? { vendorId: row.vendorId } : {}),
        })
        id = ok ? existing.id : null
        if (ok) updated++
      } else {
        id = await addProduct({
          categoryId: row.categoryId,
          vendorId: row.vendorId ?? options.fallbackVendorId ?? null,
          name: row.name, price: row.price,
          stock: row.stock, barcode: row.barcode,
          isActive: true,
          sortOrder: products.value.length,
        })
        if (id) created++
      }
      if (!id) {
        failed.push(row.name)
      } else if (row.image) {
        try {
          await uploadProductImage(id, await compressImage(row.image))
          images++
        } catch {
          failedImages.push(row.name)
        }
      }
      options.onProgress?.(i + 1)
    }
    await pullFromServer()
    return { created, updated, images, failed, failedImages }
  }

  return { products, loadProducts: pullFromServer, getActiveProducts, findByBarcode, searchProducts, addProduct, updateProduct, deleteProduct, toggleProduct, importProducts }
}
