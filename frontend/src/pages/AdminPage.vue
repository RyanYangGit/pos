<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { showConfirmDialog, showSuccessToast, showFailToast } from 'vant'
import { useAuth } from '@/composables/useAuth'
import { useSync } from '@/composables/useSync'
import { parseServerTime } from '@/utils/format'
import { authHeaders } from '@/utils/token'
import { getDatabase } from '@/db'
import { exportOrdersCsv, exportAllJson, importJson } from '@/services/export'
import { LOCALE } from '@/constants/locale'

const { isSuperAdmin } = useAuth()
const { syncEnabled, toggleSync } = useSync()

// --- Tabs ---
type Tab = 'users' | 'companies' | 'shop' | 'data' | 'audit' | 'cash'
const activeTab = ref<Tab>('users')

// --- Shop settings ---
const shopName = ref('')
const deviceName = ref('')
const orderPrefix = ref('')

async function loadShopSettings() {
  const db = getDatabase()
  const settings = await db.app_settings.findOne('default').exec()
  if (settings) {
    shopName.value = settings.shopName
    deviceName.value = settings.deviceName
    orderPrefix.value = settings.orderPrefix
  }
}

async function saveSettings() {
  const db = getDatabase()
  const settings = await db.app_settings.findOne('default').exec()
  if (settings) {
    await settings.patch({
      shopName: shopName.value,
      deviceName: deviceName.value,
      orderPrefix: orderPrefix.value,
    })
    showSuccessToast('已儲存')
  }
}

// --- Data management ---
async function handleExportCsv() {
  try {
    await exportOrdersCsv()
    showSuccessToast('CSV 已匯出')
  } catch { showFailToast('匯出失敗') }
}

async function handleExportJson() {
  try {
    await exportAllJson()
    showSuccessToast('JSON 已匯出')
  } catch { showFailToast('匯出失敗') }
}

function handleImport() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    try {
      await importJson(file)
      showSuccessToast('匯入成功')
    } catch { showFailToast('匯入失敗') }
  }
  input.click()
}

async function handleClearData() {
  try {
    await showConfirmDialog({ title: '清除資料', message: LOCALE.clearDataConfirm })
    const db = getDatabase()
    await Promise.all([
      db.categories.find().remove(),
      db.products.find().remove(),
      db.orders.find().remove(),
    ])
    showSuccessToast('已清除')
  } catch { /* cancelled */ }
}

// --- Companies ---
interface CompanyItem { id: string; name: string; isActive: boolean }
const companies = ref<CompanyItem[]>([])
const showCompanyForm = ref(false)
const editingCompany = ref<CompanyItem | null>(null)
const companyForm = ref({ name: '', isActive: true })

async function loadCompanies() {
  const res = await fetch('/api/companies', { headers: authHeaders() })
  const data = await res.json()
  companies.value = data.map((c: any) => ({ id: c.id, name: c.name, isActive: c.is_active }))
}

function openAddCompany() {
  editingCompany.value = null
  companyForm.value = { name: '', isActive: true }
  showCompanyForm.value = true
}

function openEditCompany(company: CompanyItem) {
  editingCompany.value = company
  companyForm.value = { name: company.name, isActive: company.isActive }
  showCompanyForm.value = true
}

async function handleSaveCompany() {
  try {
    if (editingCompany.value) {
      const res = await fetch(`/api/companies/${editingCompany.value.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ name: companyForm.value.name, is_active: companyForm.value.isActive }),
      })
      if (!res.ok) { showFailToast('更新失敗'); return }
    } else {
      const res = await fetch('/api/companies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ name: companyForm.value.name }),
      })
      if (!res.ok) { showFailToast('建立失敗'); return }
    }
    showCompanyForm.value = false
    showSuccessToast('已儲存')
    await loadCompanies()
  } catch { showFailToast('操作失敗') }
}

async function handleDeleteCompany(id: string) {
  try {
    await showConfirmDialog({ title: '確定要刪除此公司嗎？' })
    const res = await fetch(`/api/companies/${id}`, { method: 'DELETE', headers: authHeaders() })
    if (!res.ok) { showFailToast('刪除失敗'); return }
    showSuccessToast('已刪除')
    await loadCompanies()
  } catch { /* cancelled */ }
}

// --- Users ---
interface UserItem { id: string; username: string; displayName: string; role: string; companyId: string | null }
const users = ref<UserItem[]>([])
const showUserForm = ref(false)
const editingUser = ref<UserItem | null>(null)
const userForm = ref({ username: '', displayName: '', password: '', role: 'cashier', companyId: '' })

async function loadUsers() {
  const res = await fetch('/api/users', { headers: authHeaders() })
  const data = await res.json()
  users.value = data.map((u: any) => ({
    id: u.id, username: u.username, displayName: u.display_name, role: u.role, companyId: u.company_id,
  }))
}

function openAddUser() {
  editingUser.value = null
  userForm.value = { username: '', displayName: '', password: '', role: 'cashier', companyId: '' }
  showUserForm.value = true
}

function openEditUser(user: UserItem) {
  editingUser.value = user
  userForm.value = { username: user.username, displayName: user.displayName, password: '', role: user.role, companyId: user.companyId || '' }
  showUserForm.value = true
}

async function handleSaveUser() {
  try {
    if (editingUser.value) {
      const body: any = { display_name: userForm.value.displayName, role: userForm.value.role }
      if (userForm.value.password) body.password = userForm.value.password
      if (isSuperAdmin.value && userForm.value.companyId) body.company_id = userForm.value.companyId
      const res = await fetch(`/api/users/${editingUser.value.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(body),
      })
      if (!res.ok) { showFailToast((await res.json()).detail || '更新失敗'); return }
    } else {
      const body: any = {
        username: userForm.value.username,
        display_name: userForm.value.displayName,
        password: userForm.value.password,
        role: userForm.value.role,
      }
      if (isSuperAdmin.value && userForm.value.companyId) body.company_id = userForm.value.companyId
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(body),
      })
      if (!res.ok) { showFailToast((await res.json()).detail || '建立失敗'); return }
    }
    showUserForm.value = false
    showSuccessToast('已儲存')
    await loadUsers()
  } catch { showFailToast('操作失敗') }
}

async function handleDeleteUser(id: string) {
  try {
    await showConfirmDialog({ title: '確定要刪除此帳號嗎？' })
    const res = await fetch(`/api/users/${id}`, { method: 'DELETE', headers: authHeaders() })
    if (!res.ok) { showFailToast((await res.json()).detail || '刪除失敗'); return }
    showSuccessToast('已刪除')
    await loadUsers()
  } catch { /* cancelled */ }
}

// --- Cash Counts ---
interface CashCountItem {
  id: string
  user_display_name: string
  bill_1000: number
  bill_500: number
  bill_100: number
  coin_50: number
  coin_10: number
  coin_5: number
  coin_1: number
  total: number
  note: string | null
  created_at: string
}
const cashCounts = ref<CashCountItem[]>([])

async function loadCashCounts() {
  try {
    const res = await fetch('/api/cash-counts?limit=100', { headers: authHeaders() })
    if (res.ok) cashCounts.value = await res.json()
  } catch { /* offline */ }
}

function formatCashTime(isoStr: string): string {
  const d = parseServerTime(isoStr)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}/${dd} ${hh}:${mi}`
}

function formatCashBreakdown(c: CashCountItem): string {
  const parts: string[] = []
  if (c.bill_1000) parts.push(`$1000×${c.bill_1000}`)
  if (c.bill_500) parts.push(`$500×${c.bill_500}`)
  if (c.bill_100) parts.push(`$100×${c.bill_100}`)
  if (c.coin_50) parts.push(`$50×${c.coin_50}`)
  if (c.coin_10) parts.push(`$10×${c.coin_10}`)
  if (c.coin_5) parts.push(`$5×${c.coin_5}`)
  if (c.coin_1) parts.push(`$1×${c.coin_1}`)
  return parts.join('、')
}

// --- Audit Logs ---
interface AuditLogItem {
  id: string
  product_id: string
  product_name: string
  user_display_name: string
  action: string
  changes: string
  created_at: string
}
const auditLogs = ref<AuditLogItem[]>([])

async function loadAuditLogs() {
  try {
    const res = await fetch('/api/product-audit-logs?limit=200', { headers: authHeaders() })
    if (res.ok) {
      auditLogs.value = await res.json()
    }
  } catch { /* offline */ }
}

function formatAuditAction(action: string): string {
  const map: Record<string, string> = { update: '修改', create: '新增', delete: '刪除', toggle: '上/下架' }
  return map[action] || action
}

function formatAuditChanges(changesJson: string): string {
  try {
    const changes = JSON.parse(changesJson)
    const labels: Record<string, string> = {
      price: '價格', stock: '庫存', barcode: '條碼',
      categoryId: '分類', isActive: '狀態', name: '名稱',
    }
    return Object.entries(changes).map(([key, val]: [string, any]) => {
      const label = labels[key] || key
      if (val.from !== undefined && val.to !== undefined) {
        const from = val.from === null ? '無' : val.from === true ? '上架' : val.from === false ? '下架' : val.from
        const to = val.to === null ? '無' : val.to === true ? '上架' : val.to === false ? '下架' : val.to
        return `${label}: ${from} → ${to}`
      }
      return `${label}: ${JSON.stringify(val)}`
    }).join('、')
  } catch { return changesJson }
}

function formatAuditTime(isoStr: string): string {
  const d = parseServerTime(isoStr)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}/${dd} ${hh}:${mi}`
}

onMounted(async () => {
  if (isSuperAdmin.value) {
    await loadCompanies()
  }
  await loadUsers()
  await loadShopSettings()
})
</script>

<template>
  <div class="admin-page d-flex flex-column bg-surface h-100">
    <!-- Header -->
    <div class="bg-white border-bottom px-4 py-3 d-flex align-items-center gap-4 flex-shrink-0">
      <h1 class="fs-5 fw-bold text-primary mb-0">後台管理</h1>
      <div class="tab-group d-flex gap-1 p-1 rounded">
        <button
          class="tab-btn"
          :class="activeTab === 'users' ? 'tab-btn--active' : ''"
          @click="activeTab = 'users'; loadUsers()"
        >帳號管理</button>
        <button
          v-if="isSuperAdmin"
          class="tab-btn"
          :class="activeTab === 'companies' ? 'tab-btn--active' : ''"
          @click="activeTab = 'companies'; loadCompanies()"
        >公司管理</button>
        <button
          class="tab-btn"
          :class="activeTab === 'shop' ? 'tab-btn--active' : ''"
          @click="activeTab = 'shop'"
        >店舖設定</button>
        <button
          class="tab-btn"
          :class="activeTab === 'data' ? 'tab-btn--active' : ''"
          @click="activeTab = 'data'"
        >資料管理</button>
        <button
          class="tab-btn"
          :class="activeTab === 'audit' ? 'tab-btn--active' : ''"
          @click="activeTab = 'audit'; loadAuditLogs()"
        >修改紀錄</button>
        <button
          class="tab-btn"
          :class="activeTab === 'cash' ? 'tab-btn--active' : ''"
          @click="activeTab = 'cash'; loadCashCounts()"
        >點鈔紀錄</button>
      </div>
    </div>

    <!-- Users Tab -->
    <div v-if="activeTab === 'users'" class="flex-grow-1 overflow-auto px-4 py-3">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <h2 class="small fw-semibold text-muted mb-0">帳號列表</h2>
        <button class="btn-primary d-flex align-items-center gap-1" @click="openAddUser">
          <van-icon name="plus" size="14" />新增帳號
        </button>
      </div>
      <div class="bg-white rounded border overflow-hidden">
        <table class="table table-sm mb-0 admin-table">
          <thead>
            <tr>
              <th class="text-start">顯示名稱</th>
              <th class="text-start">帳號</th>
              <th class="text-start">角色</th>
              <th v-if="isSuperAdmin" class="text-start">公司</th>
              <th class="text-center">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="users.length === 0">
              <td colspan="5" class="text-center py-5 text-muted">尚無帳號</td>
            </tr>
            <tr v-for="user in users" :key="user.id">
              <td class="fw-medium text-primary">{{ user.displayName }}</td>
              <td class="text-muted">{{ user.username }}</td>
              <td>
                <span class="badge-role"
                  :class="{
                    'badge-super': user.role === 'super_admin',
                    'badge-admin': user.role === 'admin',
                    'badge-cashier': user.role === 'cashier',
                  }">
                  {{ user.role === 'super_admin' ? '平台管理員' : user.role === 'admin' ? '管理員' : '收銀員' }}
                </span>
              </td>
              <td v-if="isSuperAdmin" class="text-muted extra-small">
                {{ companies.find(c => c.id === user.companyId)?.name || (user.role === 'super_admin' ? '—' : user.companyId) }}
              </td>
              <td class="text-center">
                <div class="d-flex align-items-center justify-content-center gap-2">
                  <button class="btn-outline btn-sm" @click="openEditUser(user)">編輯</button>
                  <button class="btn-danger-outline btn-sm" @click="handleDeleteUser(user.id)">刪除</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Companies Tab (super_admin only) -->
    <div v-else-if="activeTab === 'companies' && isSuperAdmin" class="flex-grow-1 overflow-auto px-4 py-3">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <h2 class="small fw-semibold text-muted mb-0">公司列表</h2>
        <button class="btn-primary d-flex align-items-center gap-1" @click="openAddCompany">
          <van-icon name="plus" size="14" />新增公司
        </button>
      </div>
      <div class="bg-white rounded border overflow-hidden">
        <table class="table table-sm mb-0 admin-table">
          <thead>
            <tr>
              <th class="text-start">公司名稱</th>
              <th class="text-start">ID</th>
              <th class="text-center">狀態</th>
              <th class="text-center">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="companies.length === 0">
              <td colspan="4" class="text-center py-5 text-muted">尚無公司</td>
            </tr>
            <tr v-for="company in companies" :key="company.id">
              <td class="fw-medium text-primary">{{ company.name }}</td>
              <td class="text-muted font-monospace extra-small">{{ company.id }}</td>
              <td class="text-center">
                <span class="status-badge" :class="company.isActive ? 'status-active' : 'status-inactive'">
                  {{ company.isActive ? '啟用' : '停用' }}
                </span>
              </td>
              <td class="text-center">
                <div class="d-flex align-items-center justify-content-center gap-2">
                  <button class="btn-outline btn-sm" @click="openEditCompany(company)">編輯</button>
                  <button class="btn-danger-outline btn-sm" @click="handleDeleteCompany(company.id)">刪除</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Shop Settings Tab -->
    <div v-else-if="activeTab === 'shop'" class="flex-grow-1 overflow-auto px-4 py-3">
      <div class="container-narrow">
        <div class="bg-white rounded border mb-4">
          <div class="px-4 py-3 border-bottom">
            <h2 class="small fw-semibold text-muted mb-0">店舖設定</h2>
          </div>
          <div>
            <div class="d-flex align-items-center px-4 py-3 gap-3 border-bottom">
              <label class="form-label-fixed small text-muted flex-shrink-0 mb-0">{{ LOCALE.shopName }}</label>
              <input v-model="shopName" type="text" class="form-control form-control-sm input-custom" @blur="saveSettings" />
            </div>
            <div class="d-flex align-items-center px-4 py-3 gap-3 border-bottom">
              <label class="form-label-fixed small text-muted flex-shrink-0 mb-0">{{ LOCALE.deviceName }}</label>
              <input v-model="deviceName" type="text" class="form-control form-control-sm input-custom" @blur="saveSettings" />
            </div>
            <div class="d-flex align-items-center px-4 py-3 gap-3">
              <label class="form-label-fixed small text-muted flex-shrink-0 mb-0">{{ LOCALE.orderPrefix }}</label>
              <input v-model="orderPrefix" type="text" placeholder="A" class="form-control form-control-sm input-custom" style="width: 128px;" @blur="saveSettings" />
            </div>
          </div>
        </div>

        <div class="bg-white rounded border">
          <div class="px-4 py-3 border-bottom">
            <h2 class="small fw-semibold text-muted mb-0">雲端同步</h2>
          </div>
          <div class="d-flex align-items-center justify-content-between px-4 py-3">
            <div>
              <div class="small text-primary">{{ LOCALE.cloudSync }}</div>
              <div class="extra-small text-muted mt-1">開啟後將資料同步至伺服器</div>
            </div>
            <van-switch :model-value="syncEnabled" size="24" @update:model-value="toggleSync($event as boolean)" />
          </div>
        </div>
      </div>
    </div>

    <!-- Data Management Tab -->
    <div v-else-if="activeTab === 'data'" class="flex-grow-1 overflow-auto px-4 py-3">
      <div class="container-narrow">
        <div class="bg-white rounded border">
          <div class="px-4 py-3 border-bottom">
            <h2 class="small fw-semibold text-muted mb-0">資料管理</h2>
          </div>
          <div class="px-4 py-3 d-flex flex-wrap gap-2">
            <button class="btn-outline" @click="handleExportCsv">匯出 CSV</button>
            <button class="btn-outline" @click="handleExportJson">匯出 JSON 備份</button>
            <button class="btn-outline" @click="handleImport">匯入 JSON</button>
            <button class="btn-danger-outline" @click="handleClearData">清除所有資料</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Cash Counts Tab -->
    <div v-else-if="activeTab === 'cash'" class="flex-grow-1 overflow-auto px-4 py-3">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <h2 class="small fw-semibold text-muted mb-0">點鈔紀錄</h2>
        <button class="btn-outline d-flex align-items-center gap-1" @click="loadCashCounts">
          <van-icon name="replay" size="14" />重新載入
        </button>
      </div>
      <div class="bg-white rounded border overflow-hidden">
        <table class="table table-sm mb-0 admin-table">
          <thead>
            <tr>
              <th class="text-start">時間</th>
              <th class="text-start">人員</th>
              <th class="text-end">合計</th>
              <th class="text-start">明細</th>
              <th class="text-start">備註</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="cashCounts.length === 0">
              <td colspan="5" class="text-center py-5 text-muted">尚無紀錄</td>
            </tr>
            <tr v-for="c in cashCounts" :key="c.id">
              <td class="text-muted extra-small text-nowrap">{{ formatCashTime(c.created_at) }}</td>
              <td class="fw-medium text-primary text-nowrap">{{ c.user_display_name }}</td>
              <td class="text-end fw-bold text-nowrap">NT${{ c.total.toLocaleString() }}</td>
              <td class="text-muted extra-small">{{ formatCashBreakdown(c) }}</td>
              <td class="text-muted extra-small">{{ c.note || '' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Audit Log Tab -->
    <div v-else-if="activeTab === 'audit'" class="flex-grow-1 overflow-auto px-4 py-3">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <h2 class="small fw-semibold text-muted mb-0">商品修改紀錄</h2>
        <button class="btn-outline d-flex align-items-center gap-1" @click="loadAuditLogs">
          <van-icon name="replay" size="14" />重新載入
        </button>
      </div>
      <div class="bg-white rounded border overflow-hidden">
        <table class="table table-sm mb-0 admin-table">
          <thead>
            <tr>
              <th class="text-start">時間</th>
              <th class="text-start">操作人</th>
              <th class="text-start">動作</th>
              <th class="text-start">商品</th>
              <th class="text-start">變更內容</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="auditLogs.length === 0">
              <td colspan="5" class="text-center py-5 text-muted">尚無紀錄</td>
            </tr>
            <tr v-for="log in auditLogs" :key="log.id">
              <td class="text-muted extra-small text-nowrap">{{ formatAuditTime(log.created_at) }}</td>
              <td class="fw-medium text-primary text-nowrap">{{ log.user_display_name }}</td>
              <td>
                <span class="badge-action"
                  :class="{
                    'badge-update': log.action === 'update',
                    'badge-create': log.action === 'create',
                    'badge-delete': log.action === 'delete',
                    'badge-toggle': log.action === 'toggle',
                  }">
                  {{ formatAuditAction(log.action) }}
                </span>
              </td>
              <td class="fw-medium text-primary">{{ log.product_name }}</td>
              <td class="text-muted extra-small">{{ formatAuditChanges(log.changes) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- User Form Dialog -->
    <van-popup v-model:show="showUserForm" round position="center" :duration="0" :style="{ width: '440px' }">
      <div class="dialog-content px-4 pt-4 pb-4 d-flex flex-column gap-3">
        <h2 class="fs-6 fw-bold text-primary">{{ editingUser ? '編輯帳號' : '新增帳號' }}</h2>
        <div class="d-flex flex-column gap-3">
          <div v-if="!editingUser">
            <label class="form-label extra-small text-muted">帳號</label>
            <input v-model="userForm.username" type="text" class="form-control form-control-sm input-custom" />
          </div>
          <div>
            <label class="form-label extra-small text-muted">顯示名稱</label>
            <input v-model="userForm.displayName" type="text" class="form-control form-control-sm input-custom" />
          </div>
          <div>
            <label class="form-label extra-small text-muted">密碼{{ editingUser ? '（留空則不更改）' : '' }}</label>
            <input v-model="userForm.password" type="password" class="form-control form-control-sm input-custom" />
          </div>
          <div>
            <label class="form-label extra-small text-muted">角色</label>
            <select v-model="userForm.role" class="form-select form-select-sm select-custom">
              <option value="cashier">收銀員</option>
              <option value="admin">管理員</option>
              <option v-if="isSuperAdmin" value="super_admin">平台管理員</option>
            </select>
          </div>
          <div v-if="isSuperAdmin">
            <label class="form-label extra-small text-muted">所屬公司</label>
            <select v-model="userForm.companyId" class="form-select form-select-sm select-custom">
              <option value="">— 無（平台管理員）</option>
              <option v-for="c in companies" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </div>
        </div>
        <div class="d-flex gap-3 pt-1">
          <button class="flex-grow-1 btn-outline-dialog" @click="showUserForm = false">取消</button>
          <button class="flex-grow-1 btn-primary-dialog" @click="handleSaveUser">儲存</button>
        </div>
      </div>
    </van-popup>

    <!-- Company Form Dialog -->
    <van-popup v-model:show="showCompanyForm" round position="center" :duration="0" :style="{ width: '400px' }">
      <div class="dialog-content px-4 pt-4 pb-4 d-flex flex-column gap-3">
        <h2 class="fs-6 fw-bold text-primary">{{ editingCompany ? '編輯公司' : '新增公司' }}</h2>
        <div class="d-flex flex-column gap-3">
          <div>
            <label class="form-label extra-small text-muted">公司名稱</label>
            <input v-model="companyForm.name" type="text" class="form-control form-control-sm input-custom" />
          </div>
          <div v-if="editingCompany" class="d-flex align-items-center justify-content-between">
            <span class="small text-primary">啟用狀態</span>
            <van-switch v-model="companyForm.isActive" size="22" />
          </div>
        </div>
        <div class="d-flex gap-3 pt-1">
          <button class="flex-grow-1 btn-outline-dialog" @click="showCompanyForm = false">取消</button>
          <button class="flex-grow-1 btn-primary-dialog" :disabled="!companyForm.name.trim()" @click="handleSaveCompany">儲存</button>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<style scoped>
.admin-page {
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
.bg-surface { background-color: var(--c-surface); }
.bg-white { background-color: #fff; }
.text-primary { color: var(--c-text) !important; }
.text-muted { color: var(--c-text-muted) !important; }
.rounded { border-radius: var(--radius) !important; }
.border { border: 1px solid var(--c-border) !important; }
.border-bottom { border-bottom: 1px solid var(--c-surface) !important; }
.border-top { border-top: 1px solid var(--c-surface) !important; }
.extra-small { font-size: 0.75rem; }

/* Tab group */
.tab-group {
  background-color: var(--c-surface);
  border-radius: var(--radius-sm);
}
.tab-btn {
  padding: 6px 16px;
  border-radius: var(--radius-sm);
  border: none;
  background: transparent;
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--c-text-muted);
  cursor: pointer;
  min-height: 44px;
}
.tab-btn--active {
  background-color: #fff;
  color: var(--c-text);
}

/* Inputs */
.select-custom {
  height: 36px;
  min-height: 44px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--c-border);
  font-size: 0.875rem;
  background-color: #fff;
  min-width: 160px;
}
.select-custom:focus {
  outline: none;
  border-color: var(--c-primary);
}
.input-custom {
  height: 40px;
  min-height: 44px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--c-border);
  font-size: 0.875rem;
}
.input-custom:focus {
  outline: none;
  border-color: var(--c-primary);
}

/* Buttons */
.btn-primary {
  height: 36px;
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--radius-sm);
  border: none;
  background-color: var(--c-primary);
  color: #fff;
  font-size: 0.875rem;
  font-weight: 500;
  cursor: pointer;
}
.btn-primary:disabled { opacity: 0.4; }

.btn-outline {
  height: 36px;
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--c-border);
  background: transparent;
  font-size: 0.875rem;
  color: var(--c-text);
  cursor: pointer;
}
.btn-outline:active { background-color: var(--c-surface); }

.btn-danger-outline {
  height: 36px;
  min-height: 44px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  border: 1px solid #fecaca;
  background: transparent;
  font-size: 0.75rem;
  color: #dc3545;
  cursor: pointer;
}
.btn-danger-outline:active { background-color: #fff5f5; }

.btn-sm {
  height: 28px;
  min-height: 44px;
  padding: 0 12px;
}

/* Table */
.admin-table { font-size: 0.875rem; }
.admin-table thead tr {
  background-color: var(--c-surface);
  border-bottom: 1px solid var(--c-border);
}
.admin-table thead th {
  padding: 12px 16px;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--c-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
.admin-table tbody td {
  padding: 12px 16px;
  vertical-align: middle;
}
.admin-table tbody tr + tr {
  border-top: 1px solid var(--c-surface);
}

/* Status badges */
.status-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 500;
  cursor: pointer;
  user-select: none;
}
.status-active { background-color: #dcfce7; color: #15803d; }
.status-inactive { background-color: var(--c-surface); color: var(--c-text-muted); }

/* Role badges */
.badge-role {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 500;
}
.badge-super { background-color: #f3e8ff; color: #7c3aed; }
.badge-admin { background-color: #dbeafe; color: #2563eb; }
.badge-cashier { background-color: var(--c-surface); color: var(--c-text-muted); }

/* Audit action badges */
.badge-action {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 500;
}
.badge-update { background-color: #dbeafe; color: #2563eb; }
.badge-create { background-color: #dcfce7; color: #15803d; }
.badge-delete { background-color: #fee2e2; color: #dc2626; }
.badge-toggle { background-color: #fef3c7; color: #d97706; }
.text-nowrap { white-space: nowrap; }

/* Dialog */
.dialog-content {
  --c-primary: #1a1a2e;
  --c-accent: #e94560;
  --c-surface: #f5f6f8;
  --c-border: #dee2e6;
  --c-text: #1a1a2e;
  --c-text-muted: #6c757d;
  --radius: 10px;
  --radius-sm: 6px;
}
.btn-outline-dialog {
  height: 44px;
  min-height: 44px;
  border-radius: var(--radius);
  border: 1px solid var(--c-border);
  background: transparent;
  font-size: 0.875rem;
  color: var(--c-text);
  cursor: pointer;
}
.btn-outline-dialog:active { background-color: var(--c-surface); }
.btn-primary-dialog {
  height: 44px;
  min-height: 44px;
  border-radius: var(--radius);
  border: none;
  background-color: var(--c-primary);
  color: #fff;
  font-size: 0.875rem;
  font-weight: 700;
  cursor: pointer;
}
.btn-primary-dialog:disabled { opacity: 0.4; }

.container-narrow { max-width: 672px; }
.form-label-fixed { width: 96px; }
</style>
