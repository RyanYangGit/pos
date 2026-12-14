<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { showFailToast } from 'vant'
import { LOCALE } from '@/constants/locale'
import { compressImage } from '@/utils/productImages'
import ProductImage from './ProductImage.vue'

interface CategoryLike { id: string; name: string }
interface ProductLike {
  id: string; name: string; price: number; stock: number | null
  barcode: string | null; categoryId: string; isActive: boolean; sortOrder: number
  imageId?: string | null
  promoBuy?: number | null
  promoFree?: number | null
  vendorId?: string | null
}

const props = defineProps<{
  show: boolean
  categories: CategoryLike[]
  vendors?: CategoryLike[]
  product?: ProductLike | null
  readonlyName?: boolean
  canDelete?: boolean
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  save: [data: {
    name: string
    price: number
    stock: number | null
    barcode: string | null
    categoryId: string
    vendorId: string | null
    promoBuy: number | null
    promoFree: number | null
    isActive: boolean
    sortOrder: number
  }, image: Blob | null | undefined]  // undefined = unchanged, null = remove
  delete: []
}>()

const name = ref('')
const price = ref('')
const stock = ref('')
const barcode = ref('')
const categoryId = ref('')
const vendorId = ref('')
const hasVendors = computed(() => (props.vendors?.length ?? 0) > 0)
const isActive = ref(true)
const promoBuy = ref('')
const promoFree = ref('')
// Both blank = no promo; otherwise both must be whole numbers from 1
const promoValid = computed(() => {
  const values = [promoBuy.value, promoFree.value].map(v => String(v ?? '').trim())
  return values.every(v => v === '') || values.every(v => /^[1-9]\d{0,2}$/.test(v))
})
const isEditing = computed(() => !!props.product)
const title = computed(() => isEditing.value ? LOCALE.editProduct : LOCALE.addProduct)

// undefined = unchanged, null = remove
const newImage = ref<Blob | null | undefined>(undefined)
const previewUrl = ref<string | null>(null)
const imageInputRef = ref<HTMLInputElement | null>(null)
const hasImage = computed(() => !!previewUrl.value || (newImage.value === undefined && !!props.product?.imageId))

function setImage(image: Blob | null | undefined) {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  newImage.value = image
  previewUrl.value = image ? URL.createObjectURL(image) : null
}

async function handleImageChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    setImage(await compressImage(file))
  } catch {
    showFailToast('無法讀取這張圖片')
  }
}

watch(() => props.show, (val) => {
  setImage(undefined)
  promoBuy.value = props.product?.promoBuy ? String(props.product.promoBuy) : ''
  promoFree.value = props.product?.promoFree ? String(props.product.promoFree) : ''
  if (val && props.product) {
    name.value = props.product.name
    price.value = String(props.product.price)
    stock.value = props.product.stock !== null ? String(props.product.stock) : ''
    barcode.value = props.product.barcode || ''
    categoryId.value = props.product.categoryId
    vendorId.value = props.product.vendorId || ''
    isActive.value = props.product.isActive
  } else if (val) {
    name.value = ''
    price.value = ''
    stock.value = ''
    barcode.value = ''
    categoryId.value = props.categories[0]?.id || ''
    vendorId.value = props.vendors?.length === 1 ? props.vendors[0]!.id : ''
    isActive.value = true
  }
})

function handleSave() {
  if (!canSave.value) return
  emit('save', {
    name: name.value.trim(),
    price: Number(price.value),
    stock: stock.value ? Number(stock.value) : null,
    barcode: barcode.value.trim() || null,
    categoryId: categoryId.value,
    vendorId: vendorId.value || null,
    promoBuy: promoBuy.value ? Number(promoBuy.value) : null,
    promoFree: promoFree.value ? Number(promoFree.value) : null,
    isActive: isActive.value,
    sortOrder: props.product?.sortOrder || 0,
  }, newImage.value)
  emit('update:show', false)
}

const canSave = computed(() =>
  !!name.value.trim() && !!price.value && (!hasVendors.value || !!vendorId.value) && promoValid.value
)

function handleClose() {
  emit('update:show', false)
}
</script>

<template>
  <van-popup
    :show="show"
    position="bottom"
    round
    closeable
    :duration="0"
    :style="{ height: '85%' }"
    @update:show="handleClose"
  >
    <div class="product-form px-3 pt-5 pb-3 d-flex flex-column h-100">
      <h2 class="fs-5 fw-bold text-center mb-4">{{ title }}</h2>

      <div class="flex-grow-1 overflow-auto d-flex flex-column gap-3">
        <div class="d-flex align-items-center gap-3 px-3">
          <button type="button" class="image-box flex-shrink-0" aria-label="選擇商品圖片" @click="imageInputRef?.click()">
            <img v-if="previewUrl" :src="previewUrl" alt="" />
            <ProductImage v-else-if="hasImage && product?.imageId" :image-id="product.imageId" />
            <van-icon v-else name="photograph" size="28" />
          </button>
          <div class="d-flex flex-column align-items-start gap-1">
            <button type="button" class="btn-image" @click="imageInputRef?.click()">{{ hasImage ? '更換圖片' : '加入圖片' }}</button>
            <button v-if="hasImage" type="button" class="btn-image btn-image--remove" @click="setImage(null)">移除圖片</button>
          </div>
          <input ref="imageInputRef" type="file" accept="image/*" class="d-none" @change="handleImageChange" />
        </div>

        <van-field
          v-model="name"
          :label="LOCALE.productName"
          :placeholder="`輸入${LOCALE.productName}`"
          required
          :readonly="readonlyName && isEditing"
          :class="{ 'field-readonly': readonlyName && isEditing }"
        />

        <van-field
          :label="LOCALE.productCategory"
          required
        >
          <template #input>
            <select v-model="categoryId" class="w-100 bg-transparent border-0 outline-none small">
              <option v-for="cat in categories" :key="cat.id" :value="cat.id">
                {{ cat.name }}
              </option>
            </select>
          </template>
        </van-field>

        <van-field
          v-if="hasVendors"
          label="廠商"
          required
        >
          <template #input>
            <select
              v-model="vendorId"
              class="w-100 bg-transparent border-0 outline-none small"
            >
              <option value="" disabled>請選擇廠商</option>
              <option v-for="v in vendors" :key="v.id" :value="v.id">
                {{ v.name }}
              </option>
            </select>
          </template>
        </van-field>

        <van-field
          v-model="price"
          :label="LOCALE.productPrice"
          placeholder="0"
          required
          type="number"
          inputmode="numeric"
        />

        <van-field
          v-model="stock"
          :label="LOCALE.productStock"
          :placeholder="LOCALE.productStockUnlimited"
          type="number"
          inputmode="numeric"
        />

        <van-field label="買幾送幾" :error-message="promoValid ? '' : '兩格都要填 1 以上的數字，或都留空'">
          <template #input>
            <div class="d-flex align-items-center gap-2">
              買 <input v-model="promoBuy" type="text" inputmode="numeric" placeholder="無" aria-label="買幾個" class="promo-input" />
              送 <input v-model="promoFree" type="text" inputmode="numeric" placeholder="無" aria-label="送幾個" class="promo-input" />
            </div>
          </template>
        </van-field>

        <van-field
          v-model="barcode"
          :label="LOCALE.barcode"
          :placeholder="LOCALE.barcodePlaceholder"
          clearable
        />

        <van-cell v-if="isEditing" :title="isActive ? LOCALE.productActive : LOCALE.productInactive">
          <template #right-icon>
            <van-switch v-model="isActive" size="24" />
          </template>
        </van-cell>
      </div>

      <div class="pt-3 d-flex flex-column gap-2">
        <button
          class="btn-accent w-100"
          :disabled="!canSave"
          @click="handleSave"
        >
          {{ LOCALE.saveProduct }}
        </button>
        <button
          v-if="isEditing && canDelete !== false"
          class="btn-danger-outline w-100"
          @click="emit('delete')"
        >
          刪除商品
        </button>
      </div>
    </div>

  </van-popup>
</template>

<style scoped>
.product-form {
  --c-primary: #1a1a2e;
  --c-accent: #e94560;
  --c-surface: #f5f6f8;
  --c-border: #dee2e6;
  --c-text: #1a1a2e;
  --c-text-muted: #6c757d;
  --radius: 10px;
  --radius-sm: 6px;
}
.h-100 { height: 100%; }
.outline-none { outline: none; }

.image-box {
  width: 96px;
  height: 96px;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--c-border);
  border-radius: var(--radius);
  background: #fff;
  color: var(--c-text-muted);
}
.image-box img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
/* scroll instead of squashing the rows when the form is taller than the screen */
.product-form :deep(.van-cell) { flex-shrink: 0; }
.promo-input {
  width: 56px;
  height: 36px;
  border: 1px solid var(--c-border);
  border-radius: var(--radius-sm);
  text-align: center;
}
.btn-image {
  min-height: 44px;
  padding: 0 8px;
  border: none;
  background: none;
  color: #2563eb;
  font-size: 0.875rem;
  font-weight: 500;
}
.btn-image--remove { color: #dc3545; }

.btn-accent {
  height: 56px;
  min-height: 44px;
  border-radius: var(--radius);
  background-color: var(--c-accent);
  color: #fff;
  font-size: 1rem;
  font-weight: 700;
  border: none;
  cursor: pointer;
}
.btn-accent:disabled {
  background-color: var(--c-border);
  cursor: not-allowed;
}

.btn-danger-outline {
  height: 44px;
  min-height: 44px;
  border-radius: var(--radius);
  background: transparent;
  border: 1px solid #dc3545;
  color: #dc3545;
  font-size: 0.875rem;
  font-weight: 500;
  cursor: pointer;
}
.btn-danger-outline:active {
  background-color: #fff5f5;
}
.field-readonly {
  opacity: 0.6;
}
</style>
