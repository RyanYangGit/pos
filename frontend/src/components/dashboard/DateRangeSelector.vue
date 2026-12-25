<script setup lang="ts">
import { ref, computed } from 'vue'

const start = defineModel<Date>('start', { required: true })
const end = defineModel<Date>('end', { required: true })

function pad(n: number) { return String(n).padStart(2, '0') }

function formatDisplay(d: Date): string {
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`
}

// Day offsets and month starts are worked out on each tap, as the app can stay open past midnight
function day(offset: number) {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset)
}
function monthStart(offset: number) {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth() + offset, 1)
}

const presets: { label: string; range: () => [Date, Date] }[] = [
  { label: '今日', range: () => [day(0), day(0)] },
  { label: '昨日', range: () => [day(-1), day(-1)] },
  { label: '近7天', range: () => [day(-6), day(0)] },
  { label: '本月', range: () => [monthStart(0), day(0)] },
  { label: '上月', range: () => {
    const last = monthStart(0)
    last.setDate(0)
    return [monthStart(-1), last]
  } },
]

// On the 1st, 今日 and 本月 are the same range; remember which one was tapped
const tapped = ref('今日')
const active = computed(() => {
  const key = `${formatDisplay(start.value)}~${formatDisplay(end.value)}`
  const same = presets.filter(p => p.range().map(formatDisplay).join('~') === key).map(p => p.label)
  return same.includes(tapped.value) ? tapped.value : same[0]
})

function apply(p: (typeof presets)[number]) {
  tapped.value = p.label
  const [s, e] = p.range()
  start.value = s
  end.value = e
}

const showPicker = ref(false)
const pickerType = ref<'start' | 'end'>('start')
const pickerValue = ref<string[]>([])
const minDate = new Date(2024, 0, 1)
const maxDate = ref(new Date())

function openPicker(type: 'start' | 'end') {
  pickerType.value = type
  maxDate.value = new Date()
  const d = type === 'start' ? start.value : end.value
  pickerValue.value = [String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate())]
  showPicker.value = true
}

function onConfirm({ selectedValues }: { selectedValues: (string | number)[] }) {
  const [y, m, d] = selectedValues.map(Number)
  const picked = new Date(y!, m! - 1, d!)
  if (pickerType.value === 'start') {
    start.value = picked
    if (picked > end.value) end.value = picked
  } else {
    end.value = picked
    if (picked < start.value) start.value = picked
  }
  showPicker.value = false
}
</script>

<template>
  <div class="date-range">
    <div class="d-flex gap-2 mb-3 flex-wrap">
      <button
        v-for="p in presets"
        :key="p.label"
        class="btn btn-sm preset-btn"
        :class="{ active: active === p.label }"
        @click="apply(p)"
      >{{ p.label }}</button>
    </div>
    <div class="d-flex align-items-center gap-2">
      <button class="btn btn-sm date-btn flex-grow-1" aria-label="開始日期" @click="openPicker('start')">{{ formatDisplay(start) }}</button>
      <span class="text-muted small">~</span>
      <button class="btn btn-sm date-btn flex-grow-1" aria-label="結束日期" @click="openPicker('end')">{{ formatDisplay(end) }}</button>
    </div>

    <van-popup v-model:show="showPicker" position="bottom" round :duration="0" teleport="body">
      <van-date-picker
        v-model="pickerValue"
        :title="pickerType === 'start' ? '開始日期' : '結束日期'"
        :min-date="minDate"
        :max-date="maxDate"
        @confirm="onConfirm"
        @cancel="showPicker = false"
      />
    </van-popup>
  </div>
</template>

<style scoped>
.date-range {
  --c-primary: #1a1a2e;
  --c-surface: #f5f6f8;
  --c-border: #dee2e6;
  --c-text: #1a1a2e;
}
.text-muted { color: #6c757d !important; }
.preset-btn {
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--c-border);
  background: #fff;
  color: var(--c-text);
  font-size: 0.8125rem;
  font-weight: 500;
  min-height: 36px;
}
.preset-btn:active,
.preset-btn.active {
  background: var(--c-primary);
  border-color: var(--c-primary);
  color: #fff;
}
.date-btn {
  padding: 8px 12px;
  border-radius: 6px;
  border: 1px solid var(--c-border);
  background: var(--c-surface);
  color: var(--c-text);
  font-size: 0.875rem;
  font-weight: 500;
  min-height: 40px;
  text-align: center;
}
.date-btn:active { border-color: var(--c-primary); }
</style>
