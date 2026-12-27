<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import { showFailToast } from 'vant'
import { formatCurrency } from '@/utils/format'
import { authHeaders } from '@/utils/token'
import { useVendors } from '@/composables/useVendors'
import DateRangeSelector from './DateRangeSelector.vue'

interface Line { name: string; price: number; quantity: number; free: number; total: number }
interface VendorGroup {
  vendor_id: string | null
  vendor_name: string
  items: Line[]
  total_quantity: number
  total_free: number
  total_amount: number
}

const { vendors } = useVendors()

const startDate = ref(new Date())
const endDate = ref(new Date())
const vendorId = ref('')  // '' = all vendors
const groups = ref<VendorGroup[]>([])
const loading = ref(false)
const error = ref('')

function dateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const startKey = computed(() => dateKey(startDate.value))
const endKey = computed(() => dateKey(endDate.value))
const rangeKey = computed(() => startKey.value === endKey.value ? startKey.value : `${startKey.value}_${endKey.value}`)
const rangeLabel = computed(() => rangeKey.value.replace(/-/g, '/').replace('_', ' ~ '))

let latest = 0
async function load(quiet = false) {
  const mine = ++latest // answers to earlier choices are dropped
  if (!quiet) loading.value = true
  try {
    const params = new URLSearchParams({ start_date: startKey.value, end_date: endKey.value })
    if (vendorId.value) params.set('vendor_id', vendorId.value)
    const res = await fetch(`/api/reports/vendors?${params}`, { headers: authHeaders() })
    if (!res.ok) throw new Error()
    const { vendors: rows } = await res.json()
    if (mine !== latest) return
    groups.value = rows
    error.value = ''
  } catch {
    if (mine !== latest || quiet) return // a failed refresh keeps what is shown
    groups.value = []
    error.value = '需要網路連線才能查看廠商報表'
  } finally {
    if (mine === latest) loading.value = false
  }
}

watch([startKey, endKey, vendorId], () => load(), { immediate: true })

// Keep up with the totals above, which refresh at the same pace
const timer = setInterval(() => { if (!loading.value) void load(true) }, 5 * 60_000)
onUnmounted(() => clearInterval(timer))

async function exportExcel() {
  if (groups.value.length === 0) return
  try {
    const XLSX = await import('xlsx')
    const wb = XLSX.utils.book_new()
    const usedNames = new Set<string>()
    for (const g of groups.value) {
      const rows: (string | number)[][] = [
        [`${g.vendor_name}　${rangeLabel.value}　銷售報表`],
        [],
        // The free column only appears when something was given away
        ['品名', '價格', '數量', ...(g.total_free ? ['其中贈送'] : []), '總價'],
        // A discount line has no price or quantity, only an amount
        ...g.items.map(l => [l.name, l.quantity ? l.price : '', l.quantity || '', ...(g.total_free ? [l.free] : []), l.total]),
        ['合計', '', g.total_quantity, ...(g.total_free ? [g.total_free] : []), g.total_amount],
      ]
      const ws = XLSX.utils.aoa_to_sheet(rows)
      ws['!cols'] = [{ wch: 28 }, { wch: 8 }, { wch: 8 }, { wch: 10 }]
      // Sheet names: max 31 chars, no []:*?/\ and unique
      let name = g.vendor_name.replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31) || '廠商'
      while (usedNames.has(name)) name = `${name.slice(0, 28)}_${usedNames.size}`
      usedNames.add(name)
      XLSX.utils.book_append_sheet(wb, ws, name)
    }
    const who = groups.value.length === 1 ? groups.value[0]!.vendor_name : '全部廠商'
    XLSX.writeFile(wb, `${who}_${rangeKey.value}_銷售報表.xlsx`)
  } catch {
    showFailToast('匯出失敗')
  }
}
</script>

<template>
  <div class="vendor-report bg-white rounded p-3">
    <div class="d-flex align-items-center justify-content-between mb-3">
      <h3 class="small fw-bold text-primary mb-0">廠商報表</h3>
      <button class="btn-export extra-small" :disabled="groups.length === 0" @click="exportExcel">
        <van-icon name="down" size="12" /> 匯出 Excel
      </button>
    </div>

    <DateRangeSelector v-model:start="startDate" v-model:end="endDate" class="mb-3" />

    <div v-if="vendors.length > 1" class="d-flex flex-wrap gap-2 mb-3">
      <button class="chip" :class="{ 'chip--active': vendorId === '' }" @click="vendorId = ''">全部廠商</button>
      <button
        v-for="v in vendors"
        :key="v.id"
        class="chip"
        :class="{ 'chip--active': vendorId === v.id }"
        @click="vendorId = v.id"
      >{{ v.name }}</button>
    </div>

    <div v-if="loading" class="text-center py-3 text-muted small">載入中…</div>
    <div v-else-if="error" class="text-center py-3 text-muted small">{{ error }}</div>
    <div v-else-if="groups.length === 0" class="text-center py-3 text-muted small">這段時間沒有銷售</div>
    <div v-else class="d-flex flex-column gap-4">
      <div v-for="g in groups" :key="g.vendor_id ?? 'none'">
        <div class="d-flex justify-content-between align-items-baseline mb-2">
          <span class="small fw-bold text-primary">{{ g.vendor_name }}</span>
          <span class="small fw-bold text-accent num">{{ formatCurrency(g.total_amount) }}</span>
        </div>
        <table class="w-100 report-table">
          <thead>
            <tr>
              <th class="text-start">品名</th>
              <th class="text-end">價格</th>
              <th class="text-end">數量</th>
              <th class="text-end">總價</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="l in g.items" :key="`${l.name}|${l.price}`">
              <td class="text-start">{{ l.name }}</td>
              <td class="text-end num">{{ l.quantity ? formatCurrency(l.price) : '' }}</td>
              <td class="text-end num">{{ l.quantity || '' }}<div v-if="l.free" class="free-note">含贈 {{ l.free }}</div></td>
              <td class="text-end num">{{ formatCurrency(l.total) }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td class="text-start">合計</td>
              <td></td>
              <td class="text-end num">{{ g.total_quantity }}</td>
              <td class="text-end num">{{ formatCurrency(g.total_amount) }}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.free-note {
  font-size: 0.6875rem;
  color: #15803d;
  white-space: nowrap;
}
.vendor-report {
  --c-primary: #1a1a2e;
  --c-accent: #e94560;
  --c-surface: #f5f6f8;
  --c-border: #dee2e6;
  --c-text: #1a1a2e;
  --c-text-muted: #6c757d;
  --radius: 10px;
  --radius-sm: 6px;
}
.bg-white { background-color: #fff; }
.rounded { border-radius: var(--radius) !important; }
.text-primary { color: var(--c-text) !important; }
.text-muted { color: var(--c-text-muted) !important; }
.text-accent { color: var(--c-accent); }
.extra-small { font-size: 0.75rem; }
.num { font-variant-numeric: tabular-nums; white-space: nowrap; }

.btn-export {
  border: 1px solid #4ade80;
  color: #16a34a;
  background: transparent;
  border-radius: var(--radius-sm);
  padding: 6px 10px;
  min-height: 32px;
}
.btn-export:disabled { opacity: 0.4; }

.chip {
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--c-border);
  background: #fff;
  color: var(--c-text);
  font-size: 0.8125rem;
  min-height: 36px;
}
.chip--active {
  background: var(--c-primary);
  border-color: var(--c-primary);
  color: #fff;
}

.report-table { font-size: 0.8125rem; border-collapse: collapse; }
.report-table th {
  white-space: nowrap;
  color: var(--c-text-muted);
  font-weight: 500;
  padding: 4px 0 6px;
  border-bottom: 1px solid var(--c-border);
}
.report-table td:first-child { width: 100%; }
.report-table td { padding: 6px 0; color: var(--c-text); border-bottom: 1px solid var(--c-surface); }
.report-table td + td, .report-table th + th { padding-left: 12px; }
.report-table tfoot td { font-weight: 700; border-bottom: none; border-top: 1px solid var(--c-border); }
</style>
