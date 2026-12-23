import { ref, computed } from 'vue'
import type { ProductDoc } from '@/db/schemas/product'
import { promoFreeCount, promoUnclaimed, type Promo } from '@/utils/promo'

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

const items = ref<CartItem[]>([])

export function useCart() {
  const totalItems = computed(() =>
    items.value.reduce((sum, item) => sum + item.quantity, 0)
  )

  const totalAmount = computed(() =>
    items.value.reduce((sum, item) => sum + item.subtotal, 0)
  )

  const isEmpty = computed(() => items.value.length === 0)

  /** Sets a higher quantity, adding free units just earned. Returns how many were added. */
  function raiseTo(item: CartItem, quantity: number): number {
    const gifts = promoUnclaimed(item, quantity)
    item.quantity = quantity + gifts
    item.subtotal = chargeFor(item)
    return gifts
  }

  /** Adds one unit. Returns the number of free units added on top. */
  function addItem(product: ProductDoc): number {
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
    const gifts = raiseTo(item, item.quantity + 1)
    // Haptic feedback
    if (navigator.vibrate) {
      navigator.vibrate(10)
    }
    return gifts
  }

  /** Lowering never adds free units back, so the cashier can take a gift off. */
  function updateQuantity(productId: string, quantity: number): number {
    if (quantity <= 0) {
      removeItem(productId)
      return 0
    }
    const item = items.value.find(i => i.productId === productId)
    if (!item) return 0
    if (quantity > item.quantity) return raiseTo(item, quantity)
    item.quantity = quantity
    item.subtotal = chargeFor(item)
    return 0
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
