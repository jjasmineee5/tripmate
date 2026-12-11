/*
 * ============================================================================
 * FILE: src/utils/midtransSnap.js (Helper Terpusat Midtrans Snap Sandbox)
 * FUNGSI: Memuat script Midtrans Snap satu kali saja (tanpa duplikasi antar
 *         halaman), mereset instance Snap sebelum embed agar tidak pernah
 *         muncul layar putih kosong, dan menunggu layout modal siap dirender.
 * ============================================================================
 */

let sharedSnapPromise = null

function waitForLayoutPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTimeout(resolve, 60)
      })
    })
  })
}

export function safeHideMidtransSnap() {
  try {
    if (window.snap && typeof window.snap.hide === 'function') {
      window.snap.hide()
    }
  } catch {
    // Abaikan jika tidak ada jendela Snap aktif
  }
}

export async function ensureMidtransSnap(apiOrigin) {
  if (window.snap && (typeof window.snap.embed === 'function' || typeof window.snap.pay === 'function')) {
    return window.snap
  }
  if (sharedSnapPromise) return sharedSnapPromise

  const existingScript = document.querySelector('script[src*="midtrans.com/snap/snap.js"]')
  if (existingScript) {
    sharedSnapPromise = new Promise((resolve, reject) => {
      let checks = 0
      const interval = setInterval(() => {
        if (window.snap) {
          clearInterval(interval)
          resolve(window.snap)
          return
        }
        checks += 1
        if (checks >= 50) {
          clearInterval(interval)
          sharedSnapPromise = null
          reject(new Error('Midtrans Snap membutuhkan waktu terlalu lama untuk dimuat.'))
        }
      }, 100)
    })
    return sharedSnapPromise
  }

  let clientKey = import.meta.env.VITE_MIDTRANS_CLIENT_KEY
  if (!clientKey) {
    try {
      const cfgRes = await fetch(`${apiOrigin}/api/premium/config`)
      const cfgData = await cfgRes.json()
      clientKey = cfgData.clientKey || ''
    } catch {
      clientKey = ''
    }
  }

  if (!clientKey) {
    throw new Error('Client Key Midtrans Sandbox belum dikonfigurasi.')
  }

  sharedSnapPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://app.sandbox.midtrans.com/snap/snap.js'
    script.setAttribute('data-client-key', clientKey)
    script.async = true

    script.onload = () => {
      if (window.snap) {
        resolve(window.snap)
      } else {
        setTimeout(() => {
          if (window.snap) {
            resolve(window.snap)
          } else {
            sharedSnapPromise = null
            reject(new Error('Midtrans Snap gagal diinisialisasi.'))
          }
        }, 150)
      }
    }

    script.onerror = () => {
      sharedSnapPromise = null
      script.remove()
      reject(new Error('Gagal memuat Midtrans Snap. Periksa koneksi internet kamu.'))
    }

    document.head.appendChild(script)
  })

  return sharedSnapPromise
}

export async function mountMidtransEmbed({ containerId, snapToken, callbacks = {} }) {
  if (!window.snap) {
    throw new Error('Midtrans Snap belum siap.')
  }

  // Pastikan instance Snap sebelumnya bersih agar tidak menghasilkan popup putih kosong
  safeHideMidtransSnap()

  // Tunggu sampai elemen modal Vue benar-benar selesai di-paint oleh browser
  await waitForLayoutPaint()

  const container = document.getElementById(containerId)
  if (container) {
    container.innerHTML = ''
    container.style.minHeight = '540px'
  }

  const embedFn = typeof window.snap.embed === 'function' ? window.snap.embed : window.snap.pay
  embedFn(snapToken, {
    embedId: containerId,
    ...callbacks,
  })
}
