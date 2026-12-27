import { ref, onMounted, onUnmounted } from 'vue'
import { getDatabase } from '@/db'
import { authHeaders } from '@/utils/token'
import type { OrderDoc } from '@/db/schemas/order'
import type { CartItem } from './useCart'
import type { PaymentMethod } from '@/constants/payment'
import { generateId, generateOrderNumber } from '@/utils/id'
import { todayDateKey } from '@/utils/format'
import { discountLines } from '@/utils/discount'

const UPLOAD_TIMEOUT_MS = 15_000
let pushing: Promise<void> | null = null
let pushAgain = false

/** Uploads orders the server does not have yet. Only one upload runs at a time across all pages. */
function pushUnsyncedOrders(): Promise<void> {
  if (pushing) {
    pushAgain = true // pick up orders saved after the current run read the list
    return pushing
  }
  pushing = (async () => {
    do {
      pushAgain = false
      await pushOnce()
    } while (pushAgain)
  })().finally(() => { pushing = null })
  return pushing
}

// One at a time so one failure doesn't block the rest
async function pushOnce() {
  const db = getDatabase()
  const docs = await db.orders.find().exec()
  const unsynced = docs.map((d: any) => d.toJSON() as OrderDoc).filter((o: OrderDoc) => !o.syncedAt) as OrderDoc[]
  for (const order of unsynced) {
    try {
      const res = await fetch('/api/sync/orders/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        signal: AbortSignal.timeout?.(UPLOAD_TIMEOUT_MS), // missing before iOS 16
        body: JSON.stringify({
          changeRows: [{
            newDocumentState: {
              id: order.id,
              orderNumber: order.orderNumber,
              items: order.items.map(i => ({
                productId: i.productId,
                productName: i.productName,
                unitPrice: i.unitPrice,
                quantity: i.quantity,
                subtotal: i.subtotal,
                vendorId: i.vendorId ?? null,
                vendorName: i.vendorName ?? null,
              })),
              totalAmount: order.totalAmount,
              paymentMethod: order.paymentMethod,
              note: order.note,
              deviceId: order.deviceId,
              createdAt: order.createdAt,
              deductStock: order.deductStock ?? false,
            },
            assumedMasterState: null,
          }],
        }),
      })
      if (res.ok) {
        const doc = await db.orders.findOne(order.id).exec()
        if (doc) await doc.patch({ syncedAt: Date.now() })
      }
    } catch { /* offline — try again next cycle */ }
  }
}

// Sales are saved on this device and uploaded at once, so downloads are only for what other devices
// did: every half day on the checkout page, and when someone opens the orders or report page.
//  due   = today's orders, only if the last download is half a day old
//  today = today's orders now
//  all   = every order (also the first time on this device or company)
type PullScope = 'due' | 'today' | 'all'
const PULL_EVERY_MS = 12 * 3600_000
const PULL_OVERLAP_MS = 3600_000 // allows for clock differences and orders that arrived late

async function pullOnce(scope: PullScope) {
  const db = getDatabase()
  const startedAt = Date.now()
  try {
    // How far this device is up to date is remembered with the orders, across restarts
    const settings = await db.app_settings.findOne('default').exec()
    const user = (await db.users.find().exec())[0]
    if (!settings || !user) return
    const pulledFor = user.companyId ?? user.id
    const pulledAt = settings.ordersPulledFor === pulledFor ? settings.ordersPulledAt ?? 0 : 0
    if (scope === 'due' && startedAt >= pulledAt && startedAt - pulledAt < PULL_EVERY_MS) return

    const since = Math.min(new Date().setHours(0, 0, 0, 0), pulledAt - PULL_OVERLAP_MS)
    const query = scope === 'all' || !pulledAt ? '' : `?since=${since}`
    const res = await fetch(`/api/orders${query}`, { headers: authHeaders() })
    if (!res.ok) return
    const data: any[] = await res.json()
    await db.orders.bulkUpsert(data.map(o => ({
      id: o.id,
      orderNumber: o.orderNumber,
      items: o.items.map((i: any) => ({
        productId: i.productId,
        productName: i.productName,
        unitPrice: i.unitPrice,
        quantity: i.quantity,
        subtotal: i.subtotal,
        vendorId: i.vendorId ?? null,
        vendorName: i.vendorName ?? null,
      })),
      totalAmount: o.totalAmount,
      paymentMethod: o.paymentMethod,
      note: o.note || null,
      deviceId: o.deviceId,
      createdAt: o.createdAt,
      cancelledAt: o.cancelledAt || null,
      syncedAt: startedAt, // came from server, so it's synced
    })))
    await settings.patch({ ordersPulledAt: startedAt, ordersPulledFor: pulledFor })
  } catch { /* offline — use local data */ }
}

let pulling: Promise<void> = Promise.resolve()
const waiting = new Map<PullScope, Promise<void>>()

/** Downloads run one after another; the same request from several pages runs once. */
function pullFromServer(scope: PullScope): Promise<void> {
  let run = waiting.get(scope)
  if (!run) {
    run = pulling.then(() => pullOnce(scope)).finally(() => { waiting.delete(scope) })
    waiting.set(scope, run)
    pulling = run
  }
  return run
}

// Full sync cycle: push first, then pull
export async function syncOrders(scope: PullScope) {
  await pushUnsyncedOrders()
  await pullFromServer(scope)
}

/** `onOpen`: what to download when the page opens. */
export function useOrders(onOpen: PullScope = 'due') {
  const orders = ref<OrderDoc[]>([])
  let unsub: (() => void) | null = null
  let syncTimer: ReturnType<typeof setInterval> | null = null

  function loadLocal() {
    const db = getDatabase()
    const sub = db.orders.find().$.subscribe((docs: any[]) => {
      const sorted = docs.map((d: any) => d.toJSON() as OrderDoc)
      sorted.sort((a, b) => b.createdAt - a.createdAt)
      orders.value = sorted
    })
    unsub = () => sub.unsubscribe()
  }

  onMounted(() => {
    loadLocal()
    // Sync on startup (push then pull)
    setTimeout(() => syncOrders(onOpen), onOpen === 'due' ? 2000 : 0)
    // Retries failed uploads; uses no network when nothing is waiting
    syncTimer = setInterval(() => syncOrders('due'), 30_000)
  })

  onUnmounted(() => {
    unsub?.()
    if (syncTimer) clearInterval(syncTimer)
  })

  async function createOrder(
    cartItems: CartItem[],
    totalAmount: number,
    paymentMethod: PaymentMethod,
    note?: string,
    discount = 0,
  ): Promise<OrderDoc> {
    const db = getDatabase()

    const settings = await db.app_settings.findOne('default').exec()
    if (!settings) throw new Error('Settings not found')

    const today = todayDateKey()
    let seq = settings.nextOrderSeq
    if (settings.lastOrderDate !== today) {
      seq = 1
    }

    const orderNumber = generateOrderNumber(settings.orderPrefix, seq, today)

    // Record each item's vendor as of now, so sales stay with the right vendor (works offline).
    const vendorOf = new Map<string, { vendorId: string | null; vendorName: string | null }>()
    for (const item of cartItems) {
      const product = await db.products.findOne(item.productId).exec()
      const vendorId: string | null = product?.vendorId ?? null
      const vendor = vendorId ? await db.vendors.findOne(vendorId).exec() : null
      vendorOf.set(item.productId, { vendorId, vendorName: vendor?.name ?? null })
    }

    await settings.patch({
      nextOrderSeq: seq + 1,
      lastOrderDate: today,
    })

    const lines = cartItems.map(item => ({
      productId: item.productId,
      productName: item.productName,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      subtotal: item.subtotal,
      ...vendorOf.get(item.productId),
    }))
    const order: OrderDoc = {
      id: generateId(),
      orderNumber,
      items: [...lines, ...discountLines(lines, discount)],
      totalAmount: totalAmount - discount,
      paymentMethod,
      note: note || null,
      deviceId: settings.deviceName,
      createdAt: Date.now(),
      syncedAt: null,
      cancelledAt: null,
      deductStock: true,
    }

    // Save locally first
    await db.orders.insert(order)

    // Show the new stock right away; the server deducts its own copy when the order arrives
    for (const item of cartItems) {
      const product = await db.products.findOne(item.productId).exec()
      if (product && product.stock !== null) {
        // may go negative: sell whatever is on hand
        await product.patch({ stock: product.stock - item.quantity, updatedAt: Date.now() })
      }
    }

    // Upload in the background: the sale is already saved, so the cashier never waits for the network
    void pushUnsyncedOrders()

    return order
  }

  async function cancelOrder(orderId: string) {
    const db = getDatabase()

    // The server must have the order before it can cancel it
    await pushUnsyncedOrders()

    // Cancel on server first
    const res = await fetch(`/api/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: '取消失敗' }))
      throw new Error(err.detail || '取消失敗')
    }

    // Update local DB
    const doc = await db.orders.findOne(orderId).exec()
    if (doc) await doc.patch({ cancelledAt: Date.now() })

    // Restore stock locally
    const order = orders.value.find(o => o.id === orderId)
    if (order) {
      for (const item of order.items) {
        const product = await db.products.findOne(item.productId).exec()
        if (product && product.stock !== null) {
          const newStock = product.stock + item.quantity
          await product.patch({ stock: newStock, updatedAt: Date.now() })
        }
      }
    }
  }

  async function deleteOrder(orderId: string) {
    await pushUnsyncedOrders()
    const res = await fetch(`/api/orders/${orderId}`, {
      method: 'DELETE',
      headers: authHeaders(),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: '刪除失敗' }))
      throw new Error(err.detail || '刪除失敗')
    }

    // Remove from local DB
    const db = getDatabase()
    const doc = await db.orders.findOne(orderId).exec()
    if (doc) await doc.remove()
  }

  return { orders, createOrder, cancelOrder, deleteOrder }
}
