<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { LOCALE } from '@/constants/locale'

const props = defineProps<{
  show: boolean
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  scanned: [code: string]
}>()

// Accept every common 1D label type: some vendors use numbers without a valid EAN check digit,
// which cannot be printed as EAN-13. A misread is harmless, as the whole code must match a product.
// No QR codes or other 2D types: product packaging carries unrelated ones.
const READER_OPTIONS: ReaderOptions = {
  formats: [
    'EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'Code39', 'Code93', 'Codabar', 'ITF', 'DataBar',
  ],
  tryHarder: true,
  tryRotate: true,
  tryInvert: false,
  maxNumberOfSymbols: 1,
}
const CONFIRM_READS = 2 // same code this many times in a row before accepting
const REARM_MS = 1200 // a code must be out of view this long before it counts again
const FRAME_GAP_MS = 60
const MAX_DECODE_WIDTH = 1280

const videoRef = ref<HTMLVideoElement | null>(null)
const frameRef = ref<HTMLDivElement | null>(null)
const error = ref('')
const hint = ref('')
const hintType = ref<'info' | 'warn' | 'success'>('info')
const torchSupported = ref(false)
const torchOn = ref(false)

let stream: MediaStream | null = null
let session = 0 // bumped on every start/stop so a stale start or loop ends itself
const canvas = document.createElement('canvas')

function setHint(text: string, type: 'info' | 'warn' | 'success') {
  hint.value = text
  hintType.value = type
}

function cameraErrorText(e: any): string {
  switch (e?.name) {
    case 'NotAllowedError': return '沒有鏡頭權限，請到瀏覽器設定允許使用相機'
    case 'NotFoundError':
    case 'OverconstrainedError': return '找不到可用的鏡頭'
    case 'NotReadableError': return '鏡頭被其他 App 使用中，請關閉後再試'
    default: return '無法啟動鏡頭' + (e?.message ? `：${e.message}` : '')
  }
}

async function startScanner() {
  stopScanner()
  const mine = session
  error.value = ''
  setHint('鏡頭啟動中...', 'info')

  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('此瀏覽器不支援相機')
    const [media] = await Promise.all([
      navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
      }).then(m => {
        // Closed while the permission prompt was open: release the camera right away
        if (mine !== session) m.getTracks().forEach(t => t.stop())
        else stream = m
        return m
      }),
      prepareZXingModule({
        overrides: { locateFile: (path: string, prefix: string) => path.endsWith('.wasm') ? wasmUrl : prefix + path },
        fireImmediately: true,
      }),
    ])
    const video = videoRef.value
    if (mine !== session || !video) return

    video.srcObject = media
    await video.play()
    if (mine !== session) return

    const track = media.getVideoTracks()[0]
    const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean; focusMode?: string[] }
    torchSupported.value = !!caps.torch
    if (caps.focusMode?.includes('continuous')) {
      track!.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {})
    }
    setHint('將條碼對準框內', 'info')
    scanLoop(mine, video)
  } catch (e: any) {
    if (mine !== session) return
    stopScanner()
    setHint('無法掃描', 'warn')
    error.value = cameraErrorText(e)
  }
}

/** Copies only what is inside the on-screen frame (plus a margin) at camera resolution. */
function grabFrame(video: HTMLVideoElement): ImageData | null {
  const box = frameRef.value?.getBoundingClientRect()
  const view = video.getBoundingClientRect()
  const { videoWidth: vw, videoHeight: vh } = video
  if (!box || !vw || !vh || !view.width || !view.height) return null

  // The video is shown with object-fit: cover, so undo that scale and centering
  const scale = Math.max(view.width / vw, view.height / vh)
  const toX = (px: number) => (px - view.left - view.width / 2) / scale + vw / 2
  const toY = (px: number) => (px - view.top - view.height / 2) / scale + vh / 2
  const mx = box.width * 0.12
  const my = box.height * 0.12
  const x0 = Math.max(0, Math.floor(toX(box.left - mx)))
  const y0 = Math.max(0, Math.floor(toY(box.top - my)))
  const w = Math.min(vw, Math.ceil(toX(box.right + mx))) - x0
  const h = Math.min(vh, Math.ceil(toY(box.bottom + my))) - y0
  if (w <= 0 || h <= 0) return null

  const k = Math.min(1, MAX_DECODE_WIDTH / w)
  canvas.width = Math.round(w * k)
  canvas.height = Math.round(h * k)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(video, x0, y0, w, h, 0, 0, canvas.width, canvas.height)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

async function scanLoop(mine: number, video: HTMLVideoElement) {
  let candidate = ''
  let reads = 0
  let accepted = '' // last emitted code, ignored until it leaves the view
  let acceptedSeenAt = 0
  let lastReadAt = performance.now()

  while (mine === session) {
    try {
      const image = grabFrame(video)
      const results = image ? await readBarcodes(image, READER_OPTIONS) : []
      if (mine !== session) return
      const now = performance.now()
      const code = results.find(r => r.isValid)?.text.trim() ?? ''

      if (accepted && now - acceptedSeenAt > REARM_MS) {
        accepted = ''
        setHint('將條碼對準框內', 'info')
      }
      if (code) {
        lastReadAt = now
        reads = code === candidate ? reads + 1 : 1
        candidate = code
        if (code === accepted) {
          acceptedSeenAt = now
        } else if (reads >= CONFIRM_READS) {
          accepted = code
          acceptedSeenAt = now
          setHint(`已讀取 ${code}，同商品要再掃請先移開`, 'success')
          emit('scanned', code)
        }
      } else if (!accepted && now - lastReadAt > 3000) {
        setHint('讀不到條碼，請調整距離、避免反光', 'warn')
      }
    } catch (e) {
      console.error('Barcode decode error:', e)
    }
    await new Promise(r => setTimeout(r, FRAME_GAP_MS))
  }
}

async function toggleTorch() {
  const track = stream?.getVideoTracks()[0]
  if (!track) return
  try {
    await track.applyConstraints({ advanced: [{ torch: !torchOn.value } as any] })
    torchOn.value = !torchOn.value
  } catch {
    torchSupported.value = false
  }
}

function stopScanner() {
  session++
  stream?.getTracks().forEach(t => t.stop())
  stream = null
  if (videoRef.value) videoRef.value.srcObject = null
  torchSupported.value = false
  torchOn.value = false
}

watch(() => props.show, (val) => {
  if (val) startScanner()
  else stopScanner()
}, { flush: 'post' })

onUnmounted(stopScanner)

function handleClose() {
  stopScanner()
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
    :style="{ height: '70%' }"
    @update:show="handleClose"
  >
    <div class="d-flex flex-column h-100 px-3 pt-5 pb-3">
      <h2 class="fw-bold text-center mb-2 scanner-title">{{ LOCALE.openCamera }}</h2>

      <!-- Hint bar -->
      <div
        class="hint-bar text-center mb-2"
        :class="{
          'hint-info': hintType === 'info',
          'hint-warn': hintType === 'warn',
          'hint-success': hintType === 'success',
        }"
      >
        {{ hint }}
      </div>

      <div class="flex-grow-1 position-relative overflow-hidden rounded scanner-viewport">
        <video ref="videoRef" class="scanner-video" autoplay muted playsinline />
        <!-- Scan line overlay -->
        <div class="scan-overlay">
          <div ref="frameRef" class="scan-frame">
            <div class="scan-line" />
          </div>
        </div>
        <button v-if="torchSupported" class="btn torch-btn" @click="toggleTorch">
          {{ torchOn ? '關燈' : '開燈' }}
        </button>
      </div>

      <p v-if="error" class="text-center small mt-3 error-text">{{ error }}</p>
    </div>
  </van-popup>
</template>

<style scoped>
.scanner-title {
  font-size: 1.125rem;
  color: var(--c-text);
}

.hint-bar {
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 0.8125rem;
  font-weight: 600;
  transition: all 0.3s;
}
.hint-info {
  background: #e8f4fd;
  color: #0c5da5;
}
.hint-warn {
  background: #fff3cd;
  color: #856404;
}
.hint-success {
  background: #d1e7dd;
  color: #0f5132;
}

.scanner-viewport {
  background-color: #000;
  border-radius: var(--radius, 10px);
}

.scanner-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.torch-btn {
  position: absolute;
  right: 12px;
  bottom: 12px;
  min-width: 64px;
  min-height: 44px;
  background: rgba(255, 255, 255, 0.9);
  color: var(--c-text);
  font-weight: 700;
}

.scan-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.scan-frame {
  width: 80%;
  height: 40%;
  border: 2px solid rgba(255, 255, 255, 0.6);
  border-radius: 8px;
  position: relative;
  overflow: hidden;
  box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.3);
}
.scan-line {
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: #e94560;
  box-shadow: 0 0 8px #e94560;
  animation: scan-move 2s ease-in-out infinite;
}

@keyframes scan-move {
  0%, 100% { top: 10%; }
  50% { top: 90%; }
}

.error-text {
  color: #dc3545;
}
</style>
