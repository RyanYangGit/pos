import { authHeaders } from '@/utils/token'

const MAX_SIDE = 480
const JPEG_QUALITY = 0.82

// Image ids are immutable (a new picture gets a new id), so object URLs can be reused for the
// whole session. The service worker keeps the bytes for offline use.
const urls = new Map<string, string>()
const pending = new Map<string, Promise<string | null>>()

export function cachedImageUrl(imageId: string): string | null {
  return urls.get(imageId) ?? null
}

export function loadImageUrl(imageId: string): Promise<string | null> {
  const known = urls.get(imageId)
  if (known) return Promise.resolve(known)
  let job = pending.get(imageId)
  if (!job) {
    job = (async () => {
      try {
        const res = await fetch(`/api/products/images/${imageId}`, { headers: authHeaders() })
        if (!res.ok) return null
        const url = URL.createObjectURL(await res.blob())
        urls.set(imageId, url)
        return url
      } catch {
        return null // offline and not cached yet
      } finally {
        pending.delete(imageId)
      }
    })()
    pending.set(imageId, job)
  }
  return job
}

/** Shrink to a small JPEG; phone photos and Excel pictures are far larger than the POS needs. */
export async function compressImage(source: Blob): Promise<Blob> {
  const url = URL.createObjectURL(source)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff' // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('圖片轉檔失敗'))), 'image/jpeg', JPEG_QUALITY),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function uploadProductImage(productId: string, image: Blob): Promise<void> {
  const res = await fetch(`/api/products/${productId}/image`, {
    method: 'PUT',
    headers: { 'Content-Type': image.type || 'application/octet-stream', ...authHeaders() },
    body: image,
  })
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail || '圖片上傳失敗')
}

export async function removeProductImage(productId: string): Promise<void> {
  const res = await fetch(`/api/products/${productId}/image`, { method: 'DELETE', headers: authHeaders() })
  if (!res.ok) throw new Error('圖片刪除失敗')
}
