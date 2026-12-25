<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { showToast, showSuccessToast, showFailToast } from 'vant'
import { LOCALE } from '@/constants/locale'
import { formatCurrency } from '@/utils/format'
import type { PaymentMethod } from '@/constants/payment'
import type { ProductDoc } from '@/db/schemas/product'
import { useCategories } from '@/composables/useCategories'
import { useProducts } from '@/composables/useProducts'
import { useCart, type CartItem } from '@/composables/useCart'
import { promoLabel, promoFreeCount, promoMissing } from '@/utils/promo'
import { noteDiscount } from '@/utils/discount'
import { useOrders } from '@/composables/useOrders'
import { useVendors } from '@/composables/useVendors'
import CategoryTabs from '@/components/pos/CategoryTabs.vue'
import ProductGrid from '@/components/pos/ProductGrid.vue'
import CartPanel from '@/components/pos/CartPanel.vue'
import BarcodeScannerPopup from '@/components/pos/BarcodeScannerPopup.vue'
import LinePayConfirmModal from '@/components/pos/LinePayConfirmModal.vue'
import CashCountPopup from '@/components/pos/CashCountPopup.vue'

const { categories } = useCategories()
const { products, getActiveProducts, findByBarcode, searchProducts } = useProducts()
const { items, totalItems, totalAmount, addItem, updateQuantity, removeItem, clearCart, getItems } = useCart()
const { createOrder } = useOrders()
useVendors() // keep a local vendor list so offline sales still record vendor names

const activeCategoryId = ref<string | null>(null)
const showCartSheet = ref(false)
const showCameraScanner = ref(false)
const showLinePayConfirm = ref(false)
const showCashCount = ref(false)
const linePayPendingNote = ref('')
const barcodeInput = ref('')
const barcodeInputRef = ref<HTMLInputElement | null>(null)
const tabletBarcodeInputRef = ref<HTMLInputElement | null>(null)

// Best sellers first. The order only refreshes while the cart is empty, so cards never move
// under the cashier's finger in the middle of a sale. Ties keep the server's order.
const soldRank = ref(new Map<string, number>())
watch([products, totalItems], () => {
  if (totalItems.value === 0 || soldRank.value.size === 0) {
    soldRank.value = new Map(products.value.map(p => [p.id, p.soldCount ?? 0]))
  }
}, { immediate: true })
function bySales(list: ProductDoc[]) {
  const sold = (p: ProductDoc) => soldRank.value.get(p.id) ?? 0
  return [...list].sort((a, b) => sold(b) - sold(a))
}

const searchText = computed(() => barcodeInput.value.trim())
// Typing narrows the grid across all categories; an empty box shows the selected category.
const filteredProducts = computed(() =>
  searchText.value ? searchProducts(searchText.value) : bySales(getActiveProducts(activeCategoryId.value))
)
const activeCategories = computed(() =>
  categories.value.filter(cat => getActiveProducts(cat.id).length > 0)
)

// --- Bluetooth scanner: global keystroke capture ---
// Keys normally arrive <50ms apart, but Bluetooth can stall in the middle of a code when the
// 2.4GHz band is busy (weak Wi-Fi, many devices). Gaps are measured with the event's own time, so a
// busy page does not count as a gap.
const SCAN_BURST_GAP_MS = 100
const SCAN_STALL_MS = 1500
let scanBuffer = ''
let burstStart = 0 // where the keys after the last pause begin in scanBuffer
let lastKeyAt = 0
const scannerConnected = ref(false)
let scannerDisconnectTimer: ReturnType<typeof setTimeout> | null = null

function markScannerActive() {
  scannerConnected.value = true
  // If no scan activity for 5 minutes, consider disconnected
  if (scannerDisconnectTimer) clearTimeout(scannerDisconnectTimer)
  scannerDisconnectTimer = setTimeout(() => { scannerConnected.value = false }, 5 * 60 * 1000)
}

function onGlobalKeydown(e: KeyboardEvent) {
  if (e.isComposing) return
  // AppShell mounts this page twice (phone and iPad shells); only the one on screen handles scans
  const visibleInput = [barcodeInputRef.value, tabletBarcodeInputRef.value].find(el => el?.offsetParent)
  if (!visibleInput) return
  // Ignore if user is typing in a real input (other than barcode input)
  const target = e.target as HTMLElement
  const isBarInput = target === visibleInput
  const isOtherInput = (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') && !isBarInput
  if (isOtherInput) return

  const gap = e.timeStamp - lastKeyAt
  if (gap > SCAN_STALL_MS) scanBuffer = ''
  if (!scanBuffer || gap > SCAN_BURST_GAP_MS) burstStart = scanBuffer.length

  if (e.key === 'Enter') {
    const whole = scanBuffer.trim()
    const burst = scanBuffer.slice(burstStart).trim()
    scanBuffer = ''
    if (!whole) return
    // In the barcode box slow keys may be a person typing: unless the last burst is a product or the
    // whole text, leave Enter to the box, which looks up everything in it.
    if (isBarInput && (burst.length < 4 || (!findByBarcode(burst) && searchText.value !== burst))) return
    // Stop the event so it neither submits the box again nor presses a focused button
    e.preventDefault()
    e.stopImmediatePropagation()
    if (whole.length < 4) return
    markScannerActive()
    // The start may be left over from an earlier scan that was cut off
    handleScannedCode(isBarInput || (!findByBarcode(whole) && findByBarcode(burst)) ? burst : whole)
    return
  }

  // Only collect printable single chars
  if (e.key.length === 1) {
    // If focus is not on barcode input, prevent default to avoid typing elsewhere
    if (!isBarInput) e.preventDefault()
    scanBuffer += e.key
    lastKeyAt = e.timeStamp
  }
}

onMounted(() => {
  document.addEventListener('keydown', onGlobalKeydown, true)
})

onUnmounted(() => {
  document.removeEventListener('keydown', onGlobalKeydown, true)
  if (scannerDisconnectTimer) clearTimeout(scannerDisconnectTimer)
})

function handleProductTap(product: ProductDoc) {
  if (searchText.value) addFromSearch(product)
  else {
    const promo = promoMessage(addItem(product))
    if (promo) showSuccessToast(promo)
  }
}

/** What the unit just added did for the promo: discounted it, or left only the free units to scan. */
function promoMessage(item: CartItem): string {
  const missing = promoMissing(item, item.quantity)
  if (missing) return `${promoLabel(item)}，再刷 ${missing} 個有優惠`
  const added = promoFreeCount(item, item.quantity) - promoFreeCount(item, item.quantity - 1)
  return added > 0 ? `${promoLabel(item)} 優惠\n−${formatCurrency(added * item.unitPrice)}` : ''
}

function handleCategorySelect(id: string | null) {
  activeCategoryId.value = id
  barcodeInput.value = ''
}

function handleIncrement(productId: string) {
  const item = items.value.find(i => i.productId === productId)
  if (item) updateQuantity(productId, item.quantity + 1)
}

function handleDecrement(productId: string) {
  const item = items.value.find(i => i.productId === productId)
  if (item) updateQuantity(productId, item.quantity - 1)
}

let checkingOut = false // a second tap must never create a second order

async function handleConfirmCheckout(paymentMethod: PaymentMethod, note: string, change: number) {
  const discount = noteDiscount(note)
  if (checkingOut || items.value.length === 0 || discount > totalAmount.value) return
  // LINE Pay: show confirmation modal instead of immediately creating order
  if (paymentMethod === 'line_pay') {
    linePayPendingNote.value = note
    showCartSheet.value = false
    showLinePayConfirm.value = true
    return
  }

  checkingOut = true
  try {
    await createOrder(getItems(), totalAmount.value, paymentMethod, note, discount)
    clearCart()
    showCartSheet.value = false
    if (change > 0) showSuccessToast({ message: `${LOCALE.checkoutSuccess}\n找零 ${formatCurrency(change)}`, duration: 5000 })
    else showSuccessToast(LOCALE.checkoutSuccess)
  } catch (e: any) {
    console.error('Checkout error:', e)
    showFailToast('結帳失敗: ' + (e?.message || '未知錯誤'))
  } finally {
    checkingOut = false
  }
}

async function handleLinePayConfirmed() {
  if (checkingOut || items.value.length === 0) return
  checkingOut = true
  try {
    await createOrder(getItems(), totalAmount.value, 'line_pay', linePayPendingNote.value, noteDiscount(linePayPendingNote.value))
    clearCart()
    showLinePayConfirm.value = false
    showSuccessToast('LINE Pay 收款成功！')
  } catch (e: any) {
    console.error('LINE Pay checkout error:', e)
    showFailToast('結帳失敗: ' + (e?.message || '未知錯誤'))
  } finally {
    checkingOut = false
  }
}

function handleLinePayCancelled() {
  showLinePayConfirm.value = false
  // Re-open cart sheet so cashier can change payment method
  showCartSheet.value = true
}

// --- Barcode ---

function addFromSearch(product: ProductDoc) {
  const promo = promoMessage(addItem(product))
  showSuccessToast(promo || `${product.name} ${LOCALE.barcodeAdded}`)
  barcodeInput.value = ''
  // Found it: put the on-screen keyboard away
  if (document.documentElement.classList.contains('kb-open')) (document.activeElement as HTMLElement | null)?.blur()
}

// Scanned codes must match a whole barcode, never part of another product's barcode.
function handleScannedCode(code: string) {
  const product = findByBarcode(code)
  if (product) {
    addFromSearch(product)
  } else {
    showFailToast(`${LOCALE.barcodeNotFound}\n條碼: ${code}`)
    barcodeInput.value = ''
  }
}

function handleBarcodeSubmit(e: KeyboardEvent) {
  if (e.isComposing) return // Enter is confirming a Chinese IME candidate
  const code = searchText.value
  if (!code) return

  const matches = searchProducts(code)
  const suffixMatches = /^\d{2,}$/.test(code) ? matches.filter(p => p.barcode?.endsWith(code)) : []
  const product = findByBarcode(code)
    ?? (suffixMatches.length === 1 ? suffixMatches[0] : undefined)
    ?? (matches.length === 1 ? matches[0] : undefined)

  if (product) {
    addFromSearch(product)
  } else if (matches.length > 1) {
    showToast(`有 ${matches.length} 個符合，請點選商品或繼續輸入`)
  } else {
    showFailToast(`${LOCALE.barcodeNotFound}\n${code}`)
    if (/^\d{8,}$/.test(code)) barcodeInput.value = '' // a full code: do not let the next scan add to it
  }
}

function handleCameraScanned(code: string) {
  handleScannedCode(code.trim())
}
</script>

<template>
  <!-- iPhone Layout -->
  <div class="pos-mobile d-flex flex-column h-100 d-md-none">
    <!-- Barcode input bar -->
    <div class="p-3 pb-1 flex-shrink-0">
      <div class="d-flex gap-2">
        <div class="flex-grow-1 position-relative">
          <input
            ref="barcodeInputRef"
            v-model="barcodeInput"
            type="text"
            inputmode="numeric"
            :placeholder="LOCALE.productSearchPlaceholder"
            class="form-control barcode-input"
            @keydown.enter="handleBarcodeSubmit"
          />
          <button
            v-if="barcodeInput"
            class="btn btn-link barcode-clear-btn"
            @click="barcodeInput = ''; barcodeInputRef?.focus()"
          >
            <van-icon name="clear" size="16" />
          </button>
        </div>
        <button
          class="btn btn-primary d-flex align-items-center gap-1 flex-shrink-0 scan-btn"
          @click="showCameraScanner = true"
        >
          <van-icon name="scan" size="18" />
        </button>
        <button
          class="btn d-flex align-items-center gap-1 flex-shrink-0 cash-btn"
          @click="showCashCount = true"
        >
          💰
        </button>
      </div>
      <div v-if="scannerConnected" class="scanner-status mt-1">
        <span class="scanner-dot" />條碼機已連線
      </div>
    </div>

    <CategoryTabs
      class="hide-with-keyboard"
      :categories="activeCategories"
      :active-id="searchText ? null : activeCategoryId"
      @select="handleCategorySelect"
    />

    <div class="flex-grow-1 overflow-auto">
      <ProductGrid :products="filteredProducts" @select="handleProductTap" />
    </div>

    <!-- Bottom cart summary bar (iPhone) -->
    <div
      v-if="totalItems > 0"
      class="d-flex align-items-center justify-content-between px-3 py-3 bg-primary text-white cart-summary-bar"
      @click="showCartSheet = true"
    >
      <div class="d-flex align-items-center gap-2">
        <span class="small fw-medium">{{ totalItems }}{{ LOCALE.items }}</span>
        <span class="fw-bold">{{ LOCALE.total }} {{ formatCurrency(totalAmount) }}</span>
      </div>
      <span class="small opacity-75">{{ LOCALE.viewCart }} &#9650;</span>
    </div>

    <!-- iPhone cart bottom sheet -->
    <van-popup
      v-model:show="showCartSheet"
      position="bottom"
      round
      :duration="0"
      class="cart-sheet"
    >
      <CartPanel
        :items="items"
        :total-items="totalItems"
        :total-amount="totalAmount"
        @increment="handleIncrement"
        @decrement="handleDecrement"
        @remove="removeItem"
        @clear="clearCart"
        @confirm="handleConfirmCheckout"
      />
    </van-popup>
  </div>

  <!-- iPad Layout -->
  <div class="pos-desktop d-none d-md-flex h-100">
    <!-- Left: Products area -->
    <div class="flex-grow-1 d-flex flex-column overflow-hidden">
      <!-- Barcode input bar -->
      <div class="p-3 pb-1">
        <div class="d-flex gap-2">
          <div class="flex-grow-1 position-relative">
            <input
              ref="tabletBarcodeInputRef"
              v-model="barcodeInput"
              type="text"
              inputmode="numeric"
              :placeholder="LOCALE.productSearchPlaceholder"
              class="form-control barcode-input"
              @keydown.enter="handleBarcodeSubmit"
            />
            <button
              v-if="barcodeInput"
              class="btn btn-link barcode-clear-btn"
              @click="barcodeInput = ''"
            >
              <van-icon name="clear" size="16" />
            </button>
          </div>
          <button
            class="btn btn-primary d-flex align-items-center gap-1 flex-shrink-0 scan-btn fw-bold"
            @click="showCameraScanner = true"
          >
            <van-icon name="scan" size="18" />
            {{ LOCALE.openCamera }}
          </button>
          <button
            class="btn d-flex align-items-center gap-1 flex-shrink-0 cash-btn fw-bold"
            @click="showCashCount = true"
          >
            💰 點鈔
          </button>
        </div>
        <div v-if="scannerConnected" class="scanner-status mt-1">
          <span class="scanner-dot" />條碼機已連線
        </div>
      </div>

      <CategoryTabs
        class="hide-with-keyboard"
        :categories="activeCategories"
        :active-id="searchText ? null : activeCategoryId"
        @select="handleCategorySelect"
      />
      <div class="flex-grow-1 overflow-auto">
        <ProductGrid :products="filteredProducts" @select="handleProductTap" />
      </div>
    </div>

    <!-- Right: Cart sidebar (always visible on iPad) -->
    <div class="cart-sidebar d-flex flex-column bg-white border-start">
      <CartPanel
        :items="items"
        :total-items="totalItems"
        :total-amount="totalAmount"
        @increment="handleIncrement"
        @decrement="handleDecrement"
        @remove="removeItem"
        @clear="clearCart"
        @confirm="handleConfirmCheckout"
      />
    </div>
  </div>

  <!-- LINE Pay confirmation modal -->
  <LinePayConfirmModal
    v-model:show="showLinePayConfirm"
    :total-amount="totalAmount - noteDiscount(linePayPendingNote)"
    @confirm="handleLinePayConfirmed"
    @cancel="handleLinePayCancelled"
  />

  <!-- Cash count popup -->
  <CashCountPopup v-model:show="showCashCount" />

  <!-- Camera scanner popup (shared) -->
  <BarcodeScannerPopup
    v-model:show="showCameraScanner"
    @scanned="handleCameraScanned"
  />
</template>

<style scoped>
.cart-sheet {
  height: 80%;
}
html.kb-open .cart-sheet {
  height: var(--kb-height);
}
.barcode-input {
  height: 44px;
  padding-left: 1rem;
  padding-right: 2.5rem;
  border-radius: var(--radius);
  border: 1px solid var(--c-border);
  font-size: 0.875rem;
}
.barcode-input:focus {
  border-color: var(--c-primary);
  outline: none;
  box-shadow: none;
}
.barcode-clear-btn {
  position: absolute;
  right: 0.75rem;
  top: 50%;
  transform: translateY(-50%);
  color: var(--c-text-muted);
  padding: 0;
  text-decoration: none;
}
.scan-btn {
  height: 44px;
  padding-left: 0.75rem;
  padding-right: 0.75rem;
  border-radius: var(--radius);
  background-color: var(--c-primary);
  border-color: var(--c-primary);
  color: #fff;
  font-size: 0.875rem;
  min-height: 44px;
}
.scan-btn:hover,
.scan-btn:active {
  background-color: var(--c-primary);
  border-color: var(--c-primary);
  color: #fff;
}
.cash-btn {
  height: 44px;
  padding-left: 0.75rem;
  padding-right: 0.75rem;
  border-radius: var(--radius);
  background-color: #fff;
  border: 1px solid var(--c-border);
  color: var(--c-text);
  font-size: 0.875rem;
  min-height: 44px;
}
.cash-btn:hover,
.cash-btn:active {
  background-color: var(--c-surface, #f5f5f5);
}
.cart-summary-bar {
  background-color: var(--c-primary);
  cursor: pointer;
  min-height: 44px;
}
.cart-sidebar {
  width: 320px;
  border-color: var(--c-border);
}
.scanner-status {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.75rem;
  color: #198754;
  font-weight: 500;
  padding-left: 2px;
}
.scanner-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #198754;
  animation: dot-pulse 2s ease-in-out infinite;
}
@keyframes dot-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
.extra-small {
  font-size: 0.75rem;
}
.text-muted {
  color: var(--c-text-muted, #6c757d);
}
</style>
