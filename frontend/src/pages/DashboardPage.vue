<script setup lang="ts">
import { ref, watch } from 'vue'
import { LOCALE } from '@/constants/locale'
import { useDailySales } from '@/composables/useDailySales'
import { authHeaders } from '@/utils/token'
import DailySummary from '@/components/dashboard/DailySummary.vue'
import PaymentBreakdown from '@/components/dashboard/PaymentBreakdown.vue'
import TopProducts from '@/components/dashboard/TopProducts.vue'
import CashCountList from '@/components/dashboard/CashCountList.vue'
import DateRangeSelector from '@/components/dashboard/DateRangeSelector.vue'
import VendorReport from '@/components/dashboard/VendorReport.vue'
import type { CashCountItem } from '@/components/dashboard/CashCountList.vue'

const {
  startDate,
  endDate,
  totalRevenue,
  totalTransactions,
  avgTransaction,
  paymentBreakdown,
  topProducts,
} = useDailySales()

// --- Cash Counts ---
const cashCounts = ref<CashCountItem[]>([])

function formatDateParam(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${dd}`
}

async function loadCashCounts() {
  try {
    const params = new URLSearchParams({
      limit: '200',
      start_date: formatDateParam(startDate.value),
      end_date: formatDateParam(endDate.value),
    })
    const res = await fetch(`/api/cash-counts?${params}`, { headers: authHeaders() })
    if (res.ok) cashCounts.value = await res.json()
  } catch { /* offline */ }
}

watch([startDate, endDate], () => loadCashCounts(), { immediate: true })
</script>

<template>
  <div class="dashboard-page h-100 overflow-auto bg-surface p-3">
    <h1 class="fs-5 fw-bold text-primary px-1 mb-3">{{ LOCALE.dailyReport }}</h1>

    <!-- Date range selector -->
    <div class="bg-white rounded p-3 mb-3">
      <DateRangeSelector v-model:start="startDate" v-model:end="endDate" />
    </div>

    <div class="d-flex flex-column gap-3">
      <DailySummary
        :total-revenue="totalRevenue"
        :total-transactions="totalTransactions"
        :avg-transaction="avgTransaction"
      />

      <PaymentBreakdown :data="paymentBreakdown" />

      <TopProducts :products="topProducts" />

      <CashCountList :items="cashCounts" />

      <VendorReport />
    </div>
  </div>
</template>

<style scoped>
.dashboard-page {
  --c-primary: #1a1a2e;
  --c-accent: #e94560;
  --c-surface: #f5f6f8;
  --c-border: #dee2e6;
  --c-text: #1a1a2e;
  --c-text-muted: #6c757d;
  --radius: 10px;
  --radius-sm: 6px;
}
.bg-surface { background-color: var(--c-surface); }
.bg-white { background-color: #fff; }
.text-primary { color: var(--c-text) !important; }
.text-muted { color: var(--c-text-muted) !important; }
.h-100 { height: 100%; }
.rounded { border-radius: var(--radius) !important; }
</style>
