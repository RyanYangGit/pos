<script setup lang="ts">
import type { ProductDoc } from '@/db/schemas/product'
import { formatCurrency } from '@/utils/format'
import { promoLabel } from '@/utils/promo'
import ProductImage from '@/components/product/ProductImage.vue'

defineProps<{
  product: ProductDoc
}>()

const emit = defineEmits<{
  tap: [product: ProductDoc]
}>()
</script>

<template>
  <button
    class="btn d-flex flex-column align-items-center justify-content-center border rounded p-3 product-card"
    @click="emit('tap', product)"
  >
    <span v-if="product.imageId" class="product-photo mb-2">
      <ProductImage :image-id="product.imageId" />
    </span>
    <span class="small text-center product-name">
      {{ product.name }}
    </span>
    <span v-if="product.barcode" class="product-barcode mt-1">
      {{ product.barcode }}
    </span>
    <span class="fw-bold mt-1 product-price">
      {{ formatCurrency(product.price) }}
    </span>
    <span v-if="promoLabel(product)" class="product-promo mt-1">{{ promoLabel(product) }}</span>
    <!-- Stock is informational only: goods on hand can always be sold, so it may go negative. -->
    <span
      v-if="product.stock !== null"
      class="product-stock mt-1"
      :class="{ 'product-stock--low': product.stock <= 0 }"
    >
      剩 {{ product.stock }}
    </span>
  </button>
</template>

<style scoped>
.product-card {
  background-color: #fff;
  border-color: var(--c-border) !important;
  border-radius: var(--radius);
  min-height: 120px;
  position: relative;
  text-decoration: none;
}
.product-card:hover,
.product-card:active {
  background-color: #fff;
}
/* height is fixed so cards do not jump while pictures load */
.product-photo {
  width: 100%;
  height: 88px;
}
.product-name {
  color: var(--c-text);
  line-height: 1.25;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 0.75rem;
}
@media (min-width: 768px) {
  .product-name {
    font-size: 0.875rem;
  }
  .product-price {
    font-size: 1.25rem;
  }
}
.product-barcode {
  font-size: 0.625rem;
  color: var(--c-text-muted);
  font-family: monospace;
  letter-spacing: 0.05em;
}
.product-price {
  color: var(--c-accent);
  font-size: 1.125rem;
}
.product-promo {
  padding: 0 8px;
  border-radius: 4px;
  background-color: #dcfce7;
  color: #166534;
  font-size: 0.75rem;
  font-weight: 700;
}
.product-stock {
  font-size: 0.75rem;
  color: var(--c-text-muted);
}
.product-stock--low {
  color: var(--c-accent);
}
/* Keyboard open: one short row per product */
@media (max-width: 500px) and (min-aspect-ratio: 63/100) {
  .product-card {
    display: grid !important;
    grid-template-columns: 40px 1fr auto;
    column-gap: 0.625rem;
    align-items: center;
    min-height: 52px;
    padding: 0.375rem 0.625rem !important;
  }
  .product-card > * {
    margin: 0 !important;
  }
  .product-photo {
    grid-area: 1 / 1 / 3 / 2;
    height: 40px;
  }
  .product-name {
    grid-area: 1 / 2;
    text-align: left !important;
    -webkit-line-clamp: 1;
  }
  .product-barcode {
    grid-area: 2 / 2;
    text-align: left;
    font-size: 0.75rem;
  }
  .product-price {
    grid-area: 1 / 3;
    text-align: right;
    font-size: 1rem;
  }
  .product-stock {
    grid-area: 2 / 3;
    text-align: right;
  }
  .product-promo {
    display: none;
  }
}
</style>
