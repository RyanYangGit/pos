import { createApp } from 'vue'
import { Locale } from 'vant'
import zhTW from 'vant/es/locale/lang/zh-TW'
import { registerSW } from 'virtual:pwa-register'
import App from './App.vue'
import router, { installAuthGuard } from './router'
import { initDatabase } from './db'
import { useAuth } from './composables/useAuth'
import { getToken } from './utils/token'
import { watchKeyboard } from './utils/keyboard'
import './styles/index.css'
import 'vant/es/toast/style' // showToast() is called from code, so the resolver does not add its CSS

Locale.use('zh-TW', zhTW)

// Force check for SW updates on every page load
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then(regs => {
    regs.forEach(r => r.update())
  })
}

// Auto-update: activate new SW immediately, then reload
const updateSW = registerSW({
  onNeedRefresh() {
    console.log('[PWA] New version available, updating...')
    updateSW(true)
  },
  onOfflineReady() {
    console.log('[PWA] Offline ready')
  },
  onRegisteredSW(_url, registration) {
    // Check for updates every 1 minute
    if (registration) {
      setInterval(() => { registration.update() }, 60 * 1000)
    }
  },
})

// Without this an expired login fails silently: products stay old and orders never upload
const nativeFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const token = getToken()
  const res = await nativeFetch(input, init)
  const path = new URL(input instanceof Request ? input.url : input, location.href).pathname
  // A late reply to a request made before logging in again must not end the new session
  if (res.status === 401 && token && token === getToken() && path.startsWith('/api/') && path !== '/api/auth/login') {
    void useAuth().expireSession()
  }
  return res
}

watchKeyboard()

async function bootstrap() {
  if (navigator.storage?.persist) {
    await navigator.storage.persist()
  }

  await initDatabase()

  const { userRole } = useAuth()
  installAuthGuard(() => userRole.value)

  const app = createApp(App)
  app.use(router)
  app.mount('#app')
}

bootstrap().catch(err => {
  console.error('Bootstrap failed:', err)
  document.getElementById('app')!.innerHTML = `
    <div style="padding:2rem;font-family:system-ui;color:red">
      <h2>啟動失敗</h2>
      <pre style="white-space:pre-wrap">${err?.message || err}</pre>
    </div>
  `
})
