<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { LOCALE } from '@/constants/locale'
import { PAYMENT_METHODS, type PaymentMethod } from '@/constants/payment'
import type { CartItem as CartItemType } from '@/composables/useCart'
import { formatCurrency } from '@/utils/format'
import { noteDiscount } from '@/utils/discount'
import CartItem from './CartItem.vue'

const props = defineProps<{
  items: CartItemType[]
  totalItems: number
  totalAmount: number
}>()

const cartScrollRef = ref<HTMLDivElement | null>(null)

watch(() => props.items.length, () => {
  nextTick(() => {
    if (cartScrollRef.value) {
      cartScrollRef.value.scrollTop = cartScrollRef.value.scrollHeight
    }
  })
})

const emit = defineEmits<{
  increment: [productId: string]
  decrement: [productId: string]
  remove: [productId: string]
  clear: []
  confirm: [paymentMethod: PaymentMethod, note: string, change: number]
}>()

const selectedPayment = ref<PaymentMethod>('cash')
const note = ref('')
const loading = ref(false)
const discount = computed(() => noteDiscount(note.value))
const payable = computed(() => props.totalAmount - discount.value)

// Cash received is only a change calculator; checkout works without it
const received = ref<number | null>(null)
const change = computed(() =>
  selectedPayment.value === 'cash' && received.value !== null ? received.value - payable.value : null
)
// Exact amount, then the next round 100 / 500 / 1000 a customer would hand over
const cashOptions = computed(() => {
  const total = Math.max(0, payable.value)
  const rounded = [100, 500, 1000].map(n => Math.ceil(total / n) * n)
  return [...new Set([total, ...rounded])].sort((a, b) => a - b)
})
// The keyboard takes a moment to open; then bring the field and the change below it into view
function keepInView(e: Event) {
  const field = e.target as HTMLElement
  setTimeout(() => field.scrollIntoView({ block: 'center' }), 350)
}
function setReceived(e: Event) {
  const digits = (e.target as HTMLInputElement).value.replace(/\D/g, '')
  received.value = digits ? Number(digits) : null
}
// The note may hold a discount, so it stays until the sale is done (LINE Pay can still be called off)
watch(() => props.items.length, (n) => {
  if (n > 0) return
  received.value = null
  note.value = ''
})

async function handleConfirm() {
  loading.value = true
  emit('confirm', selectedPayment.value, note.value, Math.max(0, change.value ?? 0))
  setTimeout(() => {
    loading.value = false
    selectedPayment.value = 'cash'
  }, 500)
}
</script>

<template>
  <div class="cart-panel d-flex flex-column h-100">
    <!-- Header -->
    <div class="d-flex align-items-center justify-content-between px-3 py-3 border-bottom">
      <h2 class="fw-bold mb-0 cart-title">
        {{ LOCALE.cart }} ({{ totalItems }}{{ LOCALE.items }})
      </h2>
      <button
        v-if="items.length > 0"
        class="btn btn-link p-0 text-decoration-none clear-btn"
        @click="emit('clear')"
      >
        {{ LOCALE.cartClear }}
      </button>
    </div>

    <!-- Items -->
    <div ref="cartScrollRef" class="cart-lines flex-grow-1 overflow-auto px-3">
      <div v-if="items.length === 0" class="d-flex align-items-center justify-content-center h-100 small empty-text">
        {{ LOCALE.cartEmpty }}
      </div>
      <CartItem
        v-for="item in items"
        :key="item.productId"
        :item="item"
        @increment="emit('increment', $event)"
        @decrement="emit('decrement', $event)"
        @remove="emit('remove', $event)"
      />
    </div>

    <!-- Footer: Payment + Confirm -->
    <div class="border-top p-3 bg-white">
      <!-- Discount written in the note -->
      <div v-if="items.length > 0 && discount > 0" class="d-flex justify-content-between mb-1 note-discount">
        <template v-if="payable >= 0">
          <span>優惠（原價 {{ formatCurrency(totalAmount) }}）</span>
          <span>−{{ formatCurrency(discount) }}</span>
        </template>
        <span v-else class="change-short">優惠 {{ formatCurrency(discount) }} 超過合計，請改備註</span>
      </div>

      <!-- Total -->
      <div class="d-flex align-items-center justify-content-between mb-3">
        <span class="fw-medium total-label">{{ LOCALE.total }}</span>
        <span class="fw-bold total-amount">{{ formatCurrency(Math.max(0, payable)) }}</span>
      </div>

      <!-- Payment Methods -->
      <div v-if="items.length > 0" class="mb-3">
        <div class="d-flex gap-2">
          <button
            v-for="method in PAYMENT_METHODS"
            :key="method.value"
            class="btn flex-grow-1 d-flex align-items-center justify-content-center gap-1 fw-medium small payment-btn"
            :class="selectedPayment === method.value ? 'payment-active' : 'payment-inactive'"
            @click="selectedPayment = method.value"
          >
            <span>{{ method.icon }}</span>
            <span>{{ method.label }}</span>
          </button>
        </div>
      </div>

      <!-- Cash received → change -->
      <div v-if="items.length > 0 && selectedPayment === 'cash'" class="mb-3">
        <div class="d-flex gap-2">
          <button
            v-for="amount in cashOptions"
            :key="amount"
            class="btn flex-fill cash-option"
            :class="received === amount ? 'payment-active' : 'payment-inactive'"
            @click="received = received === amount ? null : amount"
          >
            {{ amount === payable ? '剛好' : amount }}
          </button>
          <input
            :value="received ?? ''"
            type="text"
            inputmode="numeric"
            placeholder="實收"
            aria-label="實收金額"
            class="form-control note-input cash-input"
            @input="setReceived"
            @focus="keepInView"
          />
        </div>
        <div v-if="change !== null" class="d-flex justify-content-between align-items-center mt-2 change-row">
          <span class="fw-medium">{{ change < 0 ? '還差' : '找零' }}</span>
          <span class="fw-bold change-amount" :class="{ 'change-short': change < 0 }">
            {{ formatCurrency(Math.abs(change)) }}
          </span>
        </div>
      </div>

      <!-- Note -->
      <div v-if="items.length > 0" class="mb-3">
        <input
          v-model="note"
          type="text"
          placeholder="備註，打 -100 就折 100 元"
          class="form-control note-input"
        />
      </div>

      <!-- Confirm Button -->
      <button
        class="btn w-100 fw-bold confirm-btn"
        :class="items.length > 0 ? 'btn-confirm-active' : 'btn-confirm-disabled'"
        :disabled="items.length === 0 || loading || payable < 0"
        @click="handleConfirm"
      >
        {{ loading ? '...' : `${LOCALE.confirm} ${items.length > 0 ? formatCurrency(Math.max(0, payable)) : ''}` }}
      </button>
    </div>
  </div>
</template>

<style scoped>
/* Keyboard open: scroll the whole sheet, the payment part alone is taller than the screen */
html.kb-open .cart-panel {
  overflow-y: auto;
}
html.kb-open .cart-lines {
  flex: none !important;
  overflow: visible !important;
}
.cart-title {
  font-size: 1rem;
  color: var(--c-text);
}
.clear-btn {
  font-size: 0.875rem;
  color: var(--c-accent);
}
.clear-btn:hover {
  color: var(--c-accent);
}
.empty-text {
  color: var(--c-text-muted);
}
.note-discount {
  font-size: 0.875rem;
  font-weight: 600;
  color: #15803d;
}
.total-label {
  font-size: 1rem;
  color: var(--c-text-muted);
}
.total-amount {
  font-size: 1.25rem;
  color: var(--c-text);
}
.payment-btn {
  padding: 0.625rem;
  border-radius: 8px;
  border-width: 2px;
  border-style: solid;
  min-height: 44px;
}
.payment-active {
  border-color: var(--c-accent);
  background-color: #fef2f2;
  color: var(--c-accent);
}
.payment-active:hover {
  background-color: #fef2f2;
  color: var(--c-accent);
  border-color: var(--c-accent);
}
.payment-inactive {
  border-color: var(--c-border);
  background-color: #fff;
  color: var(--c-text);
}
.payment-inactive:hover {
  background-color: #fff;
  color: var(--c-text);
  border-color: var(--c-border);
}
.cash-option {
  min-width: 0;
  min-height: 44px;
  padding: 0 4px;
  border-width: 2px;
  border-style: solid;
  border-radius: 8px;
  font-size: 0.875rem;
  font-weight: 600;
}
.cash-input.cash-input {
  flex: 1 1 0;
  min-width: 56px;
  height: 44px;
}
.change-amount {
  font-size: 1.5rem;
  color: #166534;
}
.change-short {
  color: var(--c-accent);
}
.note-input {
  height: 40px;
  padding: 0 0.75rem;
  border-radius: 8px;
  border: 1px solid var(--c-border);
  font-size: 0.875rem;
  background-color: var(--c-surface);
}
.note-input:focus {
  border-color: var(--c-primary);
  outline: none;
  box-shadow: none;
}
.confirm-btn {
  height: 56px;
  border-radius: var(--radius);
  font-size: 1.125rem;
  min-height: 44px;
  color: #fff;
}
.btn-confirm-active {
  background-color: var(--c-accent);
  border-color: var(--c-accent);
  color: #fff;
}
.btn-confirm-active:hover,
.btn-confirm-active:active {
  background-color: var(--c-accent);
  border-color: var(--c-accent);
  color: #fff;
}
.btn-confirm-disabled {
  background-color: var(--c-border);
  border-color: var(--c-border);
  color: #fff;
  cursor: not-allowed;
}
</style>
