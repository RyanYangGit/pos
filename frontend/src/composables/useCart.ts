import { ref, computed, watch } from 'vue'
import type { ProductDoc } from '@/db/schemas/product'
import { promoFreeCount, type Promo } from '@/utils/promo'

export interface CartItem extends Promo {
  productId: string
  productName: string
  unitPrice: number
  quantity: number  // everything handed over, free units included
  subtotal: number  // charged units only
}

function chargeFor(item: CartItem): number {
  return item.unitPrice * (item.quantity - promoFreeCount(item, item.quantity))
}

// Kept for this window only, so an app update that reloads the page does not empty the cart
const CART_KEY = 'pos_cart'
function savedCart(): CartItem[] {
  try {
    return JSON.parse(sessionStorage.getItem(CART_KEY) ?? '[]')
  } catch {
    return []
  }
}

const items = ref<CartItem[]>(savedCart())
watch(items, (v) => { sessionStorage.setItem(CART_KEY, JSON.stringify(v)) }, { deep: true, flush: 'sync' })

export function useCart() {
  const totalItems = computed(() =>
    items.value.reduce((sum, item) => sum + item.quantity, 0)
  )

  const totalAmount = computed(() =>
    items.value.reduce((sum, item) => sum + item.subtotal, 0)
  )

  const isEmpty = computed(() => items.value.length === 0)

  /** Adds one unit and returns the cart line. Every unit is scanned, free ones included. */
  function addItem(product: ProductDoc): CartItem {
    let item = items.value.find(i => i.productId === product.id)
    if (!item) {
      items.value.push({
        productId: product.id,
        productName: product.name,
        unitPrice: product.price,
        quantity: 0,
        subtotal: 0,
        promoBuy: product.promoBuy ?? null,
        promoFree: product.promoFree ?? null,
      })
      item = items.value[items.value.length - 1]!
    }
    item.quantity += 1
    item.subtotal = chargeFor(item)
    // Haptic feedback
    if (navigator.vibrate) {
      navigator.vibrate(10)
    }
    return item
  }

  function updateQuantity(productId: string, quantity: number) {
    if (quantity <= 0) {
      removeItem(productId)
      return
    }
    const item = items.value.find(i => i.productId === productId)
    if (!item) return
    item.quantity = quantity
    item.subtotal = chargeFor(item)
  }

  function removeItem(productId: string) {
    const idx = items.value.findIndex(i => i.productId === productId)
    if (idx >= 0) {
      items.value.splice(idx, 1)
    }
  }

  function clearCart() {
    items.value = []
  }

  function getItems(): CartItem[] {
    return [...items.value]
  }

  return {
    items,
    totalItems,
    totalAmount,
    isEmpty,
    addItem,
    updateQuantity,
    removeItem,
    clearCart,
    getItems,
  }
}
