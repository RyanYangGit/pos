<script setup lang="ts">
import { ref, shallowRef, computed, onUnmounted } from 'vue'
import { showConfirmDialog, showDialog, showSuccessToast, showFailToast } from 'vant'
import { LOCALE } from '@/constants/locale'
import { useCategories } from '@/composables/useCategories'
import { useProducts } from '@/composables/useProducts'
import { useVendors } from '@/composables/useVendors'
import { useAuth } from '@/composables/useAuth'
import { authHeaders } from '@/utils/token'
import { parseProductExcel, SAMPLE_PRODUCT_NAME, type ImportRow } from '@/utils/productExcel'
import { promoLabel } from '@/utils/promo'
import { uploadProductImage, removeProductImage } from '@/utils/productImages'
import type { ProductDoc } from '@/db/schemas/product'
import ProductList from '@/components/product/ProductList.vue'
import ProductForm from '@/components/product/ProductForm.vue'

const { userRole } = useAuth()
const isAdmin = computed(() => userRole.value === 'admin' || userRole.value === 'super_admin')
const { categories, addCategory, updateCategory, deleteCategory } = useCategories()
const { products, loadProducts, addProduct, updateProduct, deleteProduct, toggleProduct, importProducts } = useProducts()
const { vendors, addVendor, renameVendor, deleteVendor } = useVendors()
const vendorNames = computed<Record<string, string>>(() =>
  Object.fromEntries(vendors.value.map(v => [v.id, v.name]))
)

async function logProductChange(productId: string, productName: string, action: string, changes: Record<string, any>) {
  try {
    await fetch('/api/product-audit-logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        product_id: productId,
        product_name: productName,
        action,
        changes: JSON.stringify(changes),
      }),
    })
  } catch { /* offline */ }
}

// --- Excel Import ---
const showImportDialog = ref(false)
const importRows = shallowRef<ImportRow[]>([])
const importPreviews = shallowRef<(string | null)[]>([])
const importWarnings = ref<string[]>([])
const importProgress = ref(0)
const imagesOnly = ref(false)
const importImageCount = computed(() => importRows.value.filter(r => r.image).length)
const importCategoryId = ref('')
const importVendorId = ref('')
const importLoading = ref(false)
const fileInputRef = ref<HTMLInputElement | null>(null)

function triggerImport() {
  fileInputRef.value?.click()
}

async function handleFileChange(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!fileInputRef.value) return
  fileInputRef.value.value = ''
  if (!file) return

  let parsed
  try {
    parsed = await parseProductExcel(new Uint8Array(await file.arrayBuffer()))
  } catch (err: any) {
    console.error('[Excel Parse Error]', err)
    showFailToast(err?.message || '讀取 Excel 失敗')
    return
  }
  if (parsed.rows.length === 0) {
    showDialog({ title: '沒有可匯入的資料', message: parsed.warnings.join('\n') || '除了範例商品以外，沒有其他商品' })
    return
  }

  setImportRows(parsed.rows)
  importWarnings.value = parsed.warnings
  importProgress.value = 0
  imagesOnly.value = false
  // Auto-create "未分類" if no categories exist
  if (categories.value.length === 0) {
    await addCategory('未分類')
    // addCategory already reloads categories
  }
  importCategoryId.value = categories.value[0]?.id ?? ''
  importVendorId.value = vendors.value.length === 1 ? vendors.value[0]!.id : ''
  showImportDialog.value = true
}

function setImportRows(rows: ImportRow[]) {
  for (const url of importPreviews.value) if (url) URL.revokeObjectURL(url)
  importRows.value = rows
  importPreviews.value = rows.map(r => (r.image ? URL.createObjectURL(r.image) : null))
}
onUnmounted(() => setImportRows([]))

async function handleConfirmImport() {
  importLoading.value = true
  try {
    // Build category map: name → id, auto-create missing ones
    const categoryMap = new Map<string, string>()
    for (const cat of categories.value) {
      categoryMap.set(cat.name, cat.id)
    }

    // Collect unique category names from import rows
    const needCategories = new Set<string>()
    for (const row of importRows.value) {
      if (row.category && !categoryMap.has(row.category)) {
        needCategories.add(row.category)
      }
    }

    // Auto-create missing categories
    for (const catName of needCategories) {
      await addCategory(catName)
      // Refresh map after adding
      const newCat = categories.value.find(c => c.name === catName)
      if (newCat) categoryMap.set(catName, newCat.id)
    }

    // Ensure fallback category exists
    if (!importCategoryId.value) {
      if (categories.value.length === 0) {
        await addCategory('未分類')
      }
      importCategoryId.value = categories.value[0]?.id ?? ''
      if (!importCategoryId.value) {
        showFailToast('請先新增分類')
        importLoading.value = false
        return
      }
    }

    // Vendors: map names → id, auto-create missing ones (needs network)
    const vendorMap = new Map<string, string>(vendors.value.map(v => [v.name, v.id]))
    for (const row of importRows.value) {
      if (row.vendor && !vendorMap.has(row.vendor)) {
        const v = await addVendor(row.vendor)
        vendorMap.set(v.name, v.id)
      }
    }
    const fallbackVendorId = importVendorId.value || null
    if (vendorMap.size > 0 && !fallbackVendorId && importRows.value.some(r => !r.vendor)) {
      showFailToast('請選擇未指定廠商的商品要歸入哪個廠商')
      importLoading.value = false
      return
    }

    // Map rows with per-row category and vendor. Existing products keep their vendor
    // unless the row names one explicitly.
    const { created, updated, images, failed, failedImages } = await importProducts(
      importRows.value.map(r => ({
        ...r,
        categoryId: (r.category && categoryMap.get(r.category)) || importCategoryId.value,
        vendorId: r.vendor ? vendorMap.get(r.vendor)! : undefined,
      })),
      {
        fallbackVendorId,
        imagesOnlyForExisting: imagesOnly.value,
        onProgress: (done) => { importProgress.value = done },
      },
    )
    showImportDialog.value = false
    const summary = `新增 ${created} 筆，更新 ${updated} 筆，圖片 ${images} 張`
    if (failed.length || failedImages.length) {
      showDialog({
        title: '部分資料沒有匯入',
        message: [
          summary,
          failed.length ? `商品沒有存進去：${failed.join('、')}` : '',
          failedImages.length ? `圖片沒有存進去：${failedImages.join('、')}` : '',
        ].filter(Boolean).join('\n'),
      })
    } else {
      showSuccessToast(summary)
    }
  } catch (err: any) {
    console.error('[Import Error]', err)
    showFailToast('匯入失敗: ' + (err?.message || String(err)))
  } finally {
    importLoading.value = false
  }
}

const showProductForm = ref(false)
const editingProduct = ref<ProductDoc | null>(null)
const showCategoryDialog = ref(false)
const newCategoryName = ref('')
const activeTab = ref(0)
const sortByStock = ref(false)
const vendorFilter = ref('')  // '' = all

const sortedProducts = computed(() => {
  const list = vendorFilter.value
    ? products.value.filter(p => p.vendorId === vendorFilter.value)
    : products.value
  if (!sortByStock.value) return list
  return [...list].sort((a, b) => {
    // null stock (unlimited) goes to bottom
    if (a.stock === null && b.stock === null) return 0
    if (a.stock === null) return 1
    if (b.stock === null) return -1
    return a.stock - b.stock
  })
})

function handleAddProduct() {
  editingProduct.value = null
  showProductForm.value = true
}

function handleEditProduct(product: ProductDoc) {
  editingProduct.value = product
  showProductForm.value = true
}

async function handleSaveProduct(data: {
  name: string; price: number; stock: number | null;
  barcode: string | null; categoryId: string; vendorId: string | null;
  promoBuy: number | null; promoFree: number | null; isActive: boolean; sortOrder: number;
}, image: Blob | null | undefined) {
  let savedId: string | null
  if (editingProduct.value) {
    const old = editingProduct.value
    const changes: Record<string, { from: any; to: any }> = {}
    if (data.price !== old.price) changes.price = { from: old.price, to: data.price }
    if (data.stock !== old.stock) changes.stock = { from: old.stock, to: data.stock }
    if (data.barcode !== old.barcode) changes.barcode = { from: old.barcode, to: data.barcode }
    if (data.categoryId !== old.categoryId) changes.categoryId = { from: old.categoryId, to: data.categoryId }
    if (data.vendorId !== (old.vendorId ?? null)) {
      changes.vendor = {
        from: old.vendorId ? vendorNames.value[old.vendorId] ?? old.vendorId : null,
        to: data.vendorId ? vendorNames.value[data.vendorId] ?? data.vendorId : null,
      }
    }
    if (data.isActive !== old.isActive) changes.isActive = { from: old.isActive, to: data.isActive }
    if (data.name !== old.name) changes.name = { from: old.name, to: data.name }

    if (promoLabel(data) !== promoLabel(old)) changes.promo = { from: promoLabel(old) || null, to: promoLabel(data) || null }
    if (image !== undefined) changes.image = { from: old.imageId ?? null, to: image ? '新圖片' : null }

    await updateProduct(old.id, data)
    savedId = old.id

    if (Object.keys(changes).length > 0) {
      await logProductChange(old.id, old.name, 'update', changes)
    }
  } else {
    savedId = await addProduct({
      ...data,
      sortOrder: products.value.length,
    })
    await logProductChange('', data.name, 'create', { name: data.name, price: data.price })
  }
  if (image !== undefined) {
    try {
      if (!savedId) throw new Error('商品尚未存到伺服器')
      if (image) await uploadProductImage(savedId, image)
      else await removeProductImage(savedId)
      await loadProducts()
    } catch (err: any) {
      showFailToast(`圖片沒有儲存：${err?.message || '請檢查網路'}`)
      return
    }
  }
  showSuccessToast('已儲存')
}

async function handleDeleteProduct(id: string) {
  try {
    await showConfirmDialog({ title: LOCALE.deleteConfirm })
    const prod = products.value.find(p => p.id === id)
    await deleteProduct(id)
    if (prod) {
      await logProductChange(id, prod.name, 'delete', {})
    }
    showSuccessToast('已刪除')
  } catch { /* cancelled */ }
}

async function handleToggleProduct(id: string) {
  const prod = products.value.find(p => p.id === id)
  await toggleProduct(id)
  if (prod) {
    await logProductChange(id, prod.name, 'toggle', {
      isActive: { from: prod.isActive, to: !prod.isActive },
    })
  }
}

async function downloadTemplate() {
  const XLSX = await import('xlsx')
  const ws = XLSX.utils.aoa_to_sheet([
    ['品名', '價格', '庫存', '條碼', '分類', '廠商'],
    [`${SAMPLE_PRODUCT_NAME}（這列不會匯入）`, 100, 10, '0000000000000', '飲料', vendors.value[0]?.name ?? '布漾'],
  ])
  ws['!cols'] = [{ wch: 30 }, { wch: 8 }, { wch: 8 }, { wch: 16 }, { wch: 12 }, { wch: 12 }]
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, '商品匯入範本')
  XLSX.writeFile(wb, '商品匯入範本.xlsx')
}

async function handleAddCategory() {
  if (!newCategoryName.value.trim()) return
  await addCategory(newCategoryName.value.trim())
  newCategoryName.value = ''
  showSuccessToast('已新增')
}

// --- Vendors ---
const newVendorName = ref('')

async function handleAddVendor() {
  const name = newVendorName.value.trim()
  if (!name) return
  try {
    await addVendor(name)
    newVendorName.value = ''
    showSuccessToast('已新增')
  } catch (e: any) {
    showFailToast(e?.message || '新增失敗')
  }
}

async function handleRenameVendor(id: string, current: string) {
  const name = window.prompt('廠商名稱', current)?.trim()
  if (!name || name === current) return
  try {
    await renameVendor(id, name)
    showSuccessToast('已修改')
  } catch (e: any) {
    showFailToast(e?.message || '修改失敗')
  }
}

async function handleDeleteVendor(id: string) {
  try {
    await showConfirmDialog({ title: '確定要刪除此廠商嗎？' })
  } catch { return }
  try {
    await deleteVendor(id)
    showSuccessToast('已刪除')
  } catch (e: any) {
    showFailToast(e?.message || '刪除失敗')
  }
}

async function handleDeleteCategory(id: string) {
  try {
    await showConfirmDialog({ title: '確定要刪除此分類嗎？' })
    await deleteCategory(id)
    showSuccessToast('已刪除')
  } catch { /* cancelled */ }
}
</script>

<template>
  <div class="products-page d-flex flex-column bg-surface min-h-100">
    <van-tabs v-model:active="activeTab" sticky>
      <van-tab :title="LOCALE.tabProducts">
        <div class="p-3">
          <div v-if="isAdmin" class="d-flex gap-2 mb-3">
            <button
              class="flex-grow-1 btn-add-dashed"
              @click="handleAddProduct"
            >
              + {{ LOCALE.addProduct }}
            </button>
            <button
              class="flex-shrink-0 btn-import-dashed d-flex align-items-center gap-1"
              @click="triggerImport"
            >
              <van-icon name="down" size="16" />
              匯入 Excel
            </button>
            <button
              class="flex-shrink-0 btn-template-dashed d-flex align-items-center gap-1"
              @click="downloadTemplate"
            >
              <van-icon name="description-o" size="16" />
              範本
            </button>
          </div>
          <div v-if="vendors.length > 1" class="d-flex flex-wrap gap-2 mb-2">
            <button
              class="cat-chip"
              :class="vendorFilter === '' ? 'cat-chip--active' : ''"
              @click="vendorFilter = ''"
            >全部廠商</button>
            <button
              v-for="v in vendors"
              :key="v.id"
              class="cat-chip"
              :class="vendorFilter === v.id ? 'cat-chip--active' : ''"
              @click="vendorFilter = v.id"
            >{{ v.name }}</button>
          </div>
          <div class="d-flex mb-3">
            <button
              class="btn-sort d-flex align-items-center gap-1"
              :class="sortByStock ? 'btn-sort--active' : ''"
              @click="sortByStock = !sortByStock"
            >
              <van-icon name="sort" size="14" />
              庫存少→多
            </button>
          </div>
          <ProductList
            :products="sortedProducts"
            :categories="categories"
            :vendor-names="vendors.length > 1 ? vendorNames : undefined"
            :can-delete="isAdmin"
            @edit="handleEditProduct"
            @toggle="handleToggleProduct"
            @delete="handleDeleteProduct"
          />
        </div>
      </van-tab>

      <van-tab v-if="isAdmin" title="廠商管理">
        <div class="p-3 d-flex flex-column gap-3">
          <div class="d-flex gap-2">
            <van-field
              v-model="newVendorName"
              placeholder="廠商名稱"
              class="flex-grow-1 rounded"
            />
            <button
              class="flex-shrink-0 btn-accent"
              :disabled="!newVendorName.trim()"
              @click="handleAddVendor"
            >
              新增廠商
            </button>
          </div>
          <div v-if="vendors.length === 0" class="small text-muted px-1">尚未建立廠商</div>
          <div v-for="v in vendors" :key="v.id" class="d-flex align-items-center px-3 py-3 bg-white rounded">
            <span class="flex-grow-1 small fw-medium text-primary">{{ v.name }}</span>
            <span class="extra-small text-muted me-3">{{ v.productCount }} 個商品</span>
            <button class="btn-icon-delete me-1" @click="handleRenameVendor(v.id, v.name)">
              <van-icon name="edit" size="18" />
            </button>
            <button class="btn-icon-delete" @click="handleDeleteVendor(v.id)">
              <van-icon name="delete-o" size="18" />
            </button>
          </div>
          <div class="extra-small text-muted px-1">每個商品屬於一個廠商；報表頁的「廠商月報」會依廠商分開計算。</div>
        </div>
      </van-tab>
      <van-tab v-if="isAdmin" :title="LOCALE.categoryManage">
        <div class="p-3 d-flex flex-column gap-3">
          <div class="d-flex gap-2">
            <van-field
              v-model="newCategoryName"
              :placeholder="LOCALE.categoryName"
              class="flex-grow-1 rounded"
            />
            <button
              class="flex-shrink-0 btn-accent"
              :disabled="!newCategoryName.trim()"
              @click="handleAddCategory"
            >
              {{ LOCALE.addCategory }}
            </button>
          </div>

          <div v-for="cat in categories" :key="cat.id" class="d-flex align-items-center px-3 py-3 bg-white rounded">
            <span class="flex-grow-1 small fw-medium text-primary">{{ cat.name }}</span>
            <button
              class="btn-icon-delete"
              @click="handleDeleteCategory(cat.id)"
            >
              <van-icon name="delete-o" size="18" />
            </button>
          </div>
        </div>
      </van-tab>
    </van-tabs>

    <ProductForm
      v-model:show="showProductForm"
      :categories="categories"
      :vendors="vendors"
      :product="editingProduct"
      :readonly-name="!isAdmin"
      :can-delete="isAdmin"
      @save="handleSaveProduct"
      @delete="editingProduct && handleDeleteProduct(editingProduct.id).then(() => { showProductForm = false })"
    />

    <!-- Hidden file input for Excel import -->
    <input
      ref="fileInputRef"
      type="file"
      accept=".xlsx,.xls,.csv"
      class="d-none"
      @change="handleFileChange"
    />

    <!-- Import preview dialog -->
    <van-popup
      v-model:show="showImportDialog"
      round
      position="bottom"
      :duration="0"
      :style="{ maxHeight: '80%' }"
    >
      <div class="import-dialog px-3 pt-4 pb-4 d-flex flex-column gap-3">
        <h2 class="fs-6 fw-bold text-primary">匯入商品 ({{ importRows.length }} 筆<template v-if="importImageCount">，{{ importImageCount }} 張圖片</template>)</h2>

        <ul v-if="importWarnings.length" class="import-warnings small mb-0">
          <li v-for="w in importWarnings" :key="w">{{ w }}</li>
        </ul>

        <label v-if="importImageCount" class="d-flex align-items-center gap-2 small">
          <input v-model="imagesOnly" type="checkbox" class="images-only-check" />
          已有的商品只補圖片，不改價格、庫存和廠商
        </label>

        <!-- Fallback category selector (for rows without category) -->
        <div>
          <div class="small text-muted mb-2">未指定分類的商品歸入</div>
          <div class="d-flex flex-wrap gap-2">
            <button
              v-for="cat in categories"
              :key="cat.id"
              class="cat-chip"
              :class="importCategoryId === cat.id ? 'cat-chip--active' : ''"
              @click="importCategoryId = cat.id"
            >
              {{ cat.name }}
            </button>
          </div>
        </div>

        <div v-if="vendors.length > 0 || importRows.some(r => r.vendor)">
          <div class="small text-muted mb-2">未指定廠商的商品歸入</div>
          <div class="d-flex flex-wrap gap-2">
            <button
              v-for="v in vendors"
              :key="v.id"
              class="cat-chip"
              :class="importVendorId === v.id ? 'cat-chip--active' : ''"
              @click="importVendorId = v.id"
            >
              {{ v.name }}
            </button>
          </div>
        </div>
        <!-- Preview list -->
        <div class="import-preview overflow-auto border rounded">
          <div
            v-for="(row, i) in importRows"
            :key="i"
            class="d-flex align-items-center gap-2 px-3 py-2 small"
            :class="{ 'border-top': i > 0 }"
          >
            <img v-if="importPreviews[i]" :src="importPreviews[i]!" alt="" class="import-thumb flex-shrink-0" />
            <span v-else-if="importImageCount" class="import-thumb flex-shrink-0" />
            <div class="flex-grow-1 import-info">
              <div class="fw-medium text-primary">{{ row.name }}</div>
              <div class="d-flex flex-wrap column-gap-2 extra-small text-muted">
                <span v-if="row.vendor">{{ row.vendor }}</span>
                <span v-if="row.category">{{ row.category }}</span>
                <span v-if="row.barcode" class="font-monospace">{{ row.barcode }}</span>
              </div>
            </div>
            <span class="text-primary flex-shrink-0">NT${{ row.price }}</span>
            <span class="text-muted flex-shrink-0" style="width: 40px; text-align: right;">
              {{ row.stock === null ? '不限' : row.stock }}
            </span>
          </div>
        </div>

        <div class="extra-small text-muted">
          已有相同條碼的商品會自動更新；無條碼則依品名比對。Excel 有「分類」「廠商」欄位會自動建立。已有商品只有在該列填了廠商時才會改廠商。圖片請放在商品那一列上，每列一張。
        </div>

        <div class="d-flex gap-3">
          <button
            class="flex-grow-1 btn-outline-cancel"
            @click="showImportDialog = false"
          >
            取消
          </button>
          <button
            class="flex-grow-1 btn-accent-import"
            :disabled="importLoading"
            @click="handleConfirmImport"
          >
            {{ importLoading ? `匯入中 ${importProgress}/${importRows.length}` : '確認匯入' }}
          </button>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<style scoped>
.products-page {
  --c-primary: #1a1a2e;
  --c-accent: #e94560;
  --c-surface: #f5f6f8;
  --c-border: #dee2e6;
  --c-text: #1a1a2e;
  --c-text-muted: #6c757d;
  --radius: 10px;
  --radius-sm: 6px;
}
.min-h-100 { min-height: 100%; }
.bg-surface { background-color: var(--c-surface); }
.bg-white { background-color: #fff; }
.text-primary { color: var(--c-text) !important; }
.text-muted { color: var(--c-text-muted) !important; }
.rounded { border-radius: var(--radius-sm) !important; }
.border { border: 1px solid var(--c-border) !important; }
.border-top { border-top: 1px solid var(--c-surface) !important; }
.extra-small { font-size: 0.75rem; }
.fw-medium { font-weight: 500; }

.btn-add-dashed {
  height: 48px;
  min-height: 44px;
  border-radius: var(--radius);
  border: 2px dashed var(--c-border);
  background: transparent;
  color: var(--c-text);
  font-size: 0.875rem;
  font-weight: 500;
  cursor: pointer;
}
.btn-add-dashed:active {
  background-color: var(--c-surface);
}

.btn-import-dashed {
  height: 48px;
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--radius);
  border: 2px dashed #4ade80;
  background: transparent;
  color: #16a34a;
  font-size: 0.875rem;
  font-weight: 500;
  cursor: pointer;
}
.btn-import-dashed:active {
  background-color: #f0fdf4;
}

.btn-template-dashed {
  height: 48px;
  min-height: 44px;
  padding: 0 12px;
  border-radius: var(--radius);
  border: 2px dashed #60a5fa;
  background: transparent;
  color: #2563eb;
  font-size: 0.875rem;
  font-weight: 500;
  cursor: pointer;
}
.btn-template-dashed:active {
  background-color: #eff6ff;
}

.btn-accent {
  height: 44px;
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--radius-sm);
  border: none;
  background-color: var(--c-accent);
  color: #fff;
  font-size: 0.875rem;
  font-weight: 500;
  cursor: pointer;
}
.btn-accent:disabled {
  background-color: var(--c-border);
}

.btn-sort {
  padding: 6px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--c-border);
  background: #fff;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--c-text-muted);
  cursor: pointer;
  min-height: 36px;
}
.btn-sort--active {
  border-color: var(--c-accent);
  background-color: #fef2f2;
  color: var(--c-accent);
}

.btn-icon-delete {
  background: none;
  border: none;
  color: #f87171;
  cursor: pointer;
  padding: 8px;
  min-width: 44px;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.import-dialog {
  --c-primary: #1a1a2e;
  --c-accent: #e94560;
  --c-surface: #f5f6f8;
  --c-border: #dee2e6;
  --c-text: #1a1a2e;
  --c-text-muted: #6c757d;
  --radius: 10px;
  --radius-sm: 6px;
}

.import-preview {
  max-height: 240px;
}
.import-info {
  min-width: 0;
  overflow-wrap: anywhere;
}
.import-thumb {
  width: 40px;
  height: 40px;
  object-fit: contain;
}
.import-warnings {
  padding: 8px 12px 8px 28px;
  border-radius: var(--radius-sm);
  background-color: #fffbeb;
  color: #92400e;
}
.images-only-check {
  width: 20px;
  height: 20px;
}

.cat-chip {
  padding: 6px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--c-border);
  background: transparent;
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--c-text);
  cursor: pointer;
  min-height: 44px;
}
.cat-chip--active {
  border-color: var(--c-accent);
  background-color: #fef2f2;
  color: var(--c-accent);
}

.btn-outline-cancel {
  height: 48px;
  min-height: 44px;
  border-radius: var(--radius);
  border: 1px solid var(--c-border);
  background: transparent;
  font-size: 0.875rem;
  color: var(--c-text);
  cursor: pointer;
}
.btn-outline-cancel:active {
  background-color: var(--c-surface);
}

.btn-accent-import {
  height: 48px;
  min-height: 44px;
  border-radius: var(--radius);
  border: none;
  background-color: var(--c-accent);
  color: #fff;
  font-size: 0.875rem;
  font-weight: 700;
  cursor: pointer;
}
.btn-accent-import:disabled {
  background-color: var(--c-border);
}
</style>
