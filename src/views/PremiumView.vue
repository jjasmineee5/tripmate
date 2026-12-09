<!--
  ============================================================================
  FILE: src/views/PremiumView.vue (Halaman TripMate Premium — Route: /premium)
  FUNGSI: Menampilkan keunggulan 5 fitur AI Premium, perbandingan Gratis vs
          Premium, pilihan paket langganan, dan pembayaran Midtrans Sandbox.
  ============================================================================
-->
<template>
  <div class="premium-page">
    <!-- HERO -->
    <section class="premium-hero">
      <div class="hero-content">
        <span class="premium-tag">✨ TRIPMATE PREMIUM</span>
        <h1>Rencanakan Perjalananmu<br />Lebih Maksimal</h1>
        <p>
          Buka fitur AI lanjutan pada Rencana Perjalanan: personalisasi preferensi spesifik,
          penyesuaian budget otomatis, rekomendasi aktivitas &amp; tempat makan sekitar, hingga
          alternatif rute perjalanan.
        </p>

        <div class="hero-actions">
          <a href="#pilih-paket" class="hero-button">
            {{ premiumStatus.isPremium ? 'Perpanjang / Lihat Paket →' : 'Lihat Paket Premium →' }}
          </a>
          <a href="#perbandingan-fitur" class="hero-secondary-link"> Bandingkan Gratis vs Premium </a>
        </div>
      </div>

      <div class="hero-decoration">
        <div class="decoration-circle">
          <span class="plane-icon">✈</span>
        </div>
        <div class="decoration-text">
          <span>Plan your trip.</span>
          <span>Enjoy your journey.</span>
        </div>
      </div>
    </section>

    <!-- STATUS PREMIUM AKTIF (KHUSUS PENGGUNA YANG SUDAH PREMIUM) -->
    <section v-if="premiumStatus.isPremium" class="active-premium-banner">
      <div class="active-premium-content">
        <span class="active-premium-badge">✦ PREMIUM AKTIF</span>
        <div>
          <h3>Akun kamu sudah menggunakan TripMate Premium</h3>
          <p v-if="premiumStatus.expiresAt">
            Masa aktif berlaku hingga <strong>{{ formatTanggal(premiumStatus.expiresAt) }}</strong>.
            Semua fitur AI Premium sudah langsung tersedia di halaman Rencana Perjalanan.
          </p>
          <p v-else>
            Semua fitur AI Premium sudah langsung tersedia di halaman Rencana Perjalanan.
          </p>
        </div>
      </div>
      <button type="button" class="notice-btn-primary" @click="router.push('/itinerary')">
        Buka Rencana Perjalanan →
      </button>
    </section>

    <!-- BENEFIT -->
    <section class="benefit-section">
      <div class="section-heading">
        <span class="section-tag">FITUR EKSKLUSIF PREMIUM</span>
        <h2>5 Fitur AI Lanjutan di Rencana Perjalanan</h2>
        <p>
          Seluruh fitur di bawah ini langsung terbuka pada panel Premium di halaman Rencana
          Perjalanan setelah langganan aktif.
        </p>
      </div>

      <div class="benefit-grid">
        <div class="benefit-card">
          <div class="benefit-icon">✦</div>
          <h3>Personalisasi Preferensi Spesifik</h3>
          <p>
            Sesuaikan itinerary lebih dalam sesuai gaya liburanmu, seperti kuliner halal, ramah
            anak, ritme santai, atau spot hidden gem.
          </p>
        </div>

        <div class="benefit-card">
          <div class="benefit-icon">⌖</div>
          <h3>Rekomendasi Aktivitas</h3>
          <p>
            Dapatkan saran aktivitas tambahan lengkap dengan waktu terbaik dan estimasi biaya, lalu
            tambahkan langsung ke hari itinerary.
          </p>
        </div>

        <div class="benefit-card">
          <div class="benefit-icon">🍽</div>
          <h3>Tempat Makan &amp; Kegiatan Sekitar</h3>
          <p>
            Temukan rekomendasi kuliner dan kegiatan menarik di sekitar lokasi yang ada pada
            rencanamu, siap dimasukkan ke jadwal.
          </p>
        </div>

        <div class="benefit-card">
          <div class="benefit-icon">↗</div>
          <h3>Penyesuaian Budget Otomatis</h3>
          <p>
            Masukkan target anggaranmu agar AI mengatur ulang aktivitas, lokasi, dan perkiraan biaya
            itinerary agar sesuai budget.
          </p>
        </div>

        <div class="benefit-card">
          <div class="benefit-icon">⟳</div>
          <h3>Alternatif Rencana Perjalanan</h3>
          <p>
            Buat variasi tema dan urutan perjalanan berbeda sebagai pembanding, lalu terapkan
            langsung ke rencanamu dalam satu klik.
          </p>
        </div>
      </div>
    </section>

    <!-- PERBANDINGAN GRATIS VS PREMIUM -->
    <section id="perbandingan-fitur" class="compare-section">
      <div class="section-heading">
        <span class="section-tag">PERBANDINGAN PAKET</span>
        <h2>Gratis vs TripMate Premium</h2>
        <p>
          Semua fitur inti TripMate tetap bisa digunakan secara gratis. Upgrade ke Premium untuk
          membuka fitur AI lanjutan pada Rencana Perjalanan.
        </p>
      </div>

      <div class="compare-card">
        <div class="compare-table-wrap">
          <table class="compare-table">
            <thead>
              <tr>
                <th>Fitur TripMate</th>
                <th class="col-center">Gratis</th>
                <th class="col-center col-premium">Premium</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in featureComparison" :key="row.label">
                <td>
                  <span class="compare-feature-name">{{ row.label }}</span>
                  <span v-if="row.detail" class="compare-feature-detail">{{ row.detail }}</span>
                </td>
                <td class="col-center">
                  <span v-if="row.free" class="status-yes" aria-label="Tersedia">✓</span>
                  <span v-else class="status-no" aria-label="Tidak tersedia">—</span>
                </td>
                <td class="col-center col-premium">
                  <span class="status-yes status-yes--premium" aria-label="Tersedia">✓</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <!-- PAKET -->
    <section id="pilih-paket" class="package-section">
      <div class="section-heading">
        <span class="section-tag">PILIH LANGGANAN</span>
        <h2>Pilih Paket Premium</h2>
        <p>
          Semua paket membuka seluruh 5 fitur AI Premium yang sama — cukup pilih durasi yang paling
          sesuai dengan kebutuhanmu.
        </p>
      </div>

      <div class="premium-container">
        <div
          v-for="paket in packages"
          :key="paket.id_paket"
          class="premium-card"
          :class="{ featured: paket.featured }"
        >
          <div v-if="paket.featured" class="popular-label">PALING POPULER</div>

          <div class="package-top">
            <h3>{{ paket.nama }}</h3>
            <p class="duration">{{ paket.durasi }}</p>
          </div>

          <div class="price">
            <span class="currency">Rp</span>
            <span class="amount">{{ formatHarga(paket.harga) }}</span>
          </div>

          <p class="description">
            {{ paket.deskripsi }}
          </p>

          <div class="package-divider"></div>

          <ul class="features">
            <li>
              <span class="check-icon">✓</span>
              Personalisasi itinerary sesuai preferensi spesifik
            </li>
            <li>
              <span class="check-icon">✓</span>
              Penyesuaian itinerary otomatis sesuai target budget
            </li>
            <li>
              <span class="check-icon">✓</span>
              Rekomendasi aktivitas &amp; tempat makan sekitar
            </li>
            <li>
              <span class="check-icon">✓</span>
              Alternatif rencana perjalanan siap terapkan
            </li>
            <li>
              <span class="check-icon">✓</span>
              Aktif selama {{ paket.durasi }} · Tanpa perpanjangan otomatis
            </li>
          </ul>

          <button
            class="choose-button"
            :class="{ featuredButton: paket.featured }"
            :disabled="loadingPackage !== null"
            @click="pilihPaket(paket)"
          >
            {{ loadingPackage === paket.id_paket ? 'Memproses...' : 'Pilih Paket' }}
          </button>
        </div>
      </div>

      <div class="payment-note">
        <span class="note-icon">🔒</span>
        <div>
          <strong>Pembayaran Aman &amp; Transparan</strong>
          <p>
            Pembayaran dilakukan satu kali melalui Midtrans Sandbox (QRIS, Virtual Account, dll.)
            sesuai paket yang dipilih. Langganan aktif segera setelah terverifikasi dan tidak
            diperpanjang secara otomatis.
          </p>
        </div>
      </div>

      <div
        v-if="paymentNotice"
        class="payment-notice"
        :class="`payment-notice--${paymentNotice.type}`"
        role="status"
      >
        <div class="notice-header">
          <span class="notice-badge">
            {{
              paymentNotice.type === 'success'
                ? '✓ Pembayaran Berhasil'
                : paymentNotice.type === 'pending'
                  ? '⏳ Menunggu Pembayaran Sandbox'
                  : '✕ Pembayaran Gagal'
            }}
          </span>
          <span v-if="paymentNotice.orderId" class="notice-order">
            Kode: {{ paymentNotice.orderId }}
          </span>
        </div>

        <h3 class="notice-title">{{ paymentNotice.title }}</h3>
        <p class="notice-text">{{ paymentNotice.message }}</p>

        <div class="notice-actions">
          <button
            v-if="paymentNotice.type === 'success'"
            type="button"
            class="notice-btn-primary"
            @click="router.push('/itinerary')"
          >
            Mulai Gunakan Fitur Premium →
          </button>

          <template v-if="paymentNotice.type === 'pending'">
            <button
              v-if="paymentNotice.snapToken"
              type="button"
              class="notice-btn-primary"
              @click="reopenSnapPayment"
            >
              Buka Pembayaran QR / VA
            </button>

            <button
              type="button"
              class="notice-btn-secondary"
              :disabled="isSyncingStatus"
              @click="checkPremiumPaymentStatus"
            >
              {{ isSyncingStatus ? 'Memeriksa...' : 'Cek Status Pembayaran' }}
            </button>

            <a
              href="https://simulator.sandbox.midtrans.com/"
              target="_blank"
              rel="noopener noreferrer"
              class="notice-link"
            >
              Buka Simulator Sandbox Midtrans ↗
            </a>
          </template>
        </div>
      </div>

      <p v-if="errorMessage" class="error-message">
        {{ errorMessage }}
      </p>
    </section>

    <!-- MODAL PEMBAYARAN PREMIUM MIDTRANS SANDBOX BERTEMA TRIPMATE -->
    <div v-if="showPaymentModal" class="snap-modal-overlay">
      <div class="snap-modal-card">
        <div class="snap-modal-header">
          <div>
            <p class="snap-modal-tag">TRIPMATE PREMIUM · PEMBAYARAN SANDBOX</p>
            <h2 class="snap-modal-title">Pembayaran Paket {{ activePaymentInfo?.packageName }}</h2>
          </div>
          <button
            type="button"
            aria-label="Tutup jendela pembayaran"
            class="snap-modal-close"
            @click="closePaymentModal"
          >
            ✕
          </button>
        </div>

        <div class="snap-modal-body">
          <div class="snap-modal-summary">
            <div>
              <div class="summary-row">
                <span class="summary-label">Kode Transaksi</span>
                <span class="summary-code">{{ activePaymentInfo?.orderId }}</span>
              </div>

              <div class="summary-plan">
                <p class="summary-label">Paket Langganan</p>
                <h3>TripMate Premium {{ activePaymentInfo?.packageName }}</h3>
                <p class="summary-duration">Masa aktif {{ activePaymentInfo?.durasi }}</p>
              </div>

              <div class="summary-total">
                <p class="summary-label">Total Pembayaran</p>
                <p class="summary-amount">Rp{{ formatHarga(activePaymentInfo?.harga || 0) }}</p>
              </div>

              <div class="summary-guide">
                <strong>Panduan Pembayaran Sandbox:</strong>
                <p>
                  Pilih QRIS atau Virtual Account di samping, lalu selesaikan uji bayar melalui
                  Simulator Sandbox Midtrans. Setelah berhasil, klik
                  <strong>Cek Status Pembayaran</strong> untuk mengaktifkan Premium.
                </p>
              </div>
            </div>

            <div class="summary-actions">
              <button
                type="button"
                class="notice-btn-primary"
                style="width: 100%"
                :disabled="isSyncingStatus"
                @click="checkPremiumPaymentStatus"
              >
                {{ isSyncingStatus ? 'Memverifikasi Pembayaran...' : '✓ Cek Status Pembayaran' }}
              </button>

              <a
                href="https://simulator.sandbox.midtrans.com/"
                target="_blank"
                rel="noopener noreferrer"
                class="summary-sim-link"
              >
                Buka Simulator Sandbox Midtrans ↗
              </a>
            </div>
          </div>

          <div class="snap-embed-box">
            <div id="premium-snap-container" class="snap-embed-inner"></div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, nextTick, onMounted } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()
const packages = ref([])
const loadingPackage = ref(null)
const errorMessage = ref('')
const paymentNotice = ref(null)
const isSyncingStatus = ref(false)
const showPaymentModal = ref(false)
const activePaymentInfo = ref(null)
const premiumStatus = ref({
  isPremium: false,
  expiresAt: null,
})

const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')
const API_URL = `${API_ORIGIN}/api/premium`

const packageDescriptions = {
  Monthly: 'Cocok untuk mencoba seluruh fitur AI Premium selama satu bulan penuh.',
  '3 Months': 'Pilihan paling populer dan lebih hemat untuk beberapa perjalanan dalam 3 bulan.',
  Yearly: 'Akses penuh fitur AI Premium sepanjang tahun dengan harga paling ekonomis.',
}

const featureComparison = [
  {
    label: 'Pencarian & Pemesanan Tiket Penerbangan',
    detail: 'Pencarian real-time rute domestik & internasional kelas Ekonomi maupun Bisnis',
    free: true,
  },
  {
    label: 'Rencana Perjalanan (AI Itinerary)',
    detail: 'Buat, edit manual aktivitas/waktu/biaya, dan simpan ke akun',
    free: true,
  },
  {
    label: 'Daftar Perlengkapan Otomatis (AI)',
    detail: 'Generate barang bawaan berdasarkan destinasi, tambah/edit item, dan checklist',
    free: true,
  },
  {
    label: 'Eksplorasi Destinasi & Riwayat Perjalanan',
    detail: 'Kelola daftar perjalanan, riwayat tiket, dan profil pengguna',
    free: true,
  },
  {
    label: 'Personalisasi Itinerary Preferensi Spesifik',
    detail: 'Sesuaikan rencana lebih detail (halal, ramah keluarga, hidden gem, ritme santai, dll.)',
    free: false,
  },
  {
    label: 'Penyesuaian Itinerary Otomatis Sesuai Target Budget',
    detail: 'AI menyusun ulang aktivitas & estimasi biaya agar cocok dengan target anggaranmu',
    free: false,
  },
  {
    label: 'Rekomendasi Aktivitas Tambahan',
    detail: 'Ide aktivitas lokal + waktu kunjungan terbaik yang bisa langsung ditambah ke jadwal',
    free: false,
  },
  {
    label: 'Rekomendasi Tempat Makan & Kegiatan Sekitar',
    detail: 'Saran kuliner dan kegiatan menarik di sekitar lokasi itinerary-mu',
    free: false,
  },
  {
    label: 'Alternatif Rencana Perjalanan',
    detail: 'Buat versi tema & urutan perjalanan berbeda lalu terapkan dalam satu klik',
    free: false,
  },
]

let snapScriptPromise = null

function formatHarga(harga) {
  return Number(harga).toLocaleString('id-ID')
}

function formatDurasi(hari) {
  return `${hari} Hari`
}

function formatTanggal(isoDate) {
  if (!isoDate) return ''
  try {
    return new Date(isoDate).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  } catch {
    return ''
  }
}

function getToken() {
  return (
    localStorage.getItem('token') ||
    localStorage.getItem('tripmate-token') ||
    localStorage.getItem('tripmate_access_token')
  )
}

async function loadSnapScript() {
  if (window.snap) return

  if (snapScriptPromise) {
    return snapScriptPromise
  }

  let clientKey = import.meta.env.VITE_MIDTRANS_CLIENT_KEY

  if (!clientKey) {
    try {
      const configRes = await fetch(`${API_URL}/config`)
      const configData = await configRes.json()
      clientKey = configData.clientKey || ''
    } catch {
      clientKey = ''
    }
  }

  if (!clientKey) {
    throw new Error('Client Key Midtrans belum dikonfigurasi.')
  }

  snapScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')

    script.src = 'https://app.sandbox.midtrans.com/snap/snap.js'
    script.setAttribute('data-client-key', clientKey)

    script.onload = () => resolve()

    script.onerror = () => {
      snapScriptPromise = null
      reject(new Error('Gagal memuat Midtrans Snap.'))
    }

    document.head.appendChild(script)
  })

  return snapScriptPromise
}

async function fetchPackages() {
  try {
    errorMessage.value = ''

    const response = await fetch(`${API_URL}/packages`)

    if (!response.ok) {
      throw new Error('Gagal mengambil data paket Premium.')
    }

    const result = await response.json()

    const data = Array.isArray(result)
      ? result
      : result.packages || result.data || result.paket || []

    if (!Array.isArray(data)) {
      throw new Error('Format data paket dari backend tidak sesuai.')
    }

    packages.value = data.map((paket) => ({
      id_paket: paket.id_paket,
      nama: paket.nama_paket,
      durasi: formatDurasi(paket.durasi_hari),
      harga: paket.harga,
      deskripsi: packageDescriptions[paket.nama_paket] || 'Nikmati fitur Premium TripMate.',
      featured: paket.nama_paket === '3 Months',
    }))
  } catch (error) {
    errorMessage.value = error.message
    console.error('Error mengambil paket Premium:', error)
  }
}

async function syncPremiumOrder(kodeTransaksi, namaPaket) {
  const token = getToken()
  if (!token || !kodeTransaksi) return false

  const syncRes = await fetch(
    `${API_URL}/transactions/${encodeURIComponent(kodeTransaksi)}/sync`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    },
  )
  const syncData = await syncRes.json().catch(() => ({}))

  if (syncRes.ok && syncData.isPremium) {
    const savedUser = JSON.parse(localStorage.getItem('tripmate-current-user') || '{}')
    if (savedUser && savedUser.id) {
      savedUser.isPremium = true
      savedUser.status_premium = 1
      localStorage.setItem('tripmate-current-user', JSON.stringify(savedUser))
      window.dispatchEvent(new Event('storage'))
    }
    await fetchPremiumStatus()

    paymentNotice.value = {
      type: 'success',
      orderId: kodeTransaksi,
      packageName: namaPaket,
      title: 'Upgrade TripMate Premium Berhasil!',
      message: `Pembayaran paket ${namaPaket || 'Premium'} telah diverifikasi. Seluruh fitur eksklusif Premium kini aktif di akun kamu.`,
    }
    return true
  }

  return false
}

async function checkPremiumPaymentStatus() {
  const orderId = activePaymentInfo.value?.orderId || paymentNotice.value?.orderId
  const packageName = activePaymentInfo.value?.packageName || paymentNotice.value?.packageName
  if (!orderId || isSyncingStatus.value) return
  isSyncingStatus.value = true
  errorMessage.value = ''

  try {
    const paid = await syncPremiumOrder(orderId, packageName)
    if (paid) {
      showPaymentModal.value = false
    } else {
      paymentNotice.value = {
        type: 'pending',
        orderId,
        snapToken: activePaymentInfo.value?.snapToken || paymentNotice.value?.snapToken,
        packageName,
        title: 'Menunggu Pembayaran Sandbox',
        message:
          'Pembayaran masih berstatus pending di Midtrans Sandbox. Selesaikan pembayaran di QR/VA Sandbox lalu klik "Cek Status Pembayaran" kembali.',
      }
    }
  } catch (err) {
    errorMessage.value = err.message || 'Gagal memeriksa status pembayaran.'
  } finally {
    isSyncingStatus.value = false
  }
}

async function openSnapPopup(snapToken, kodeTransaksi, paket) {
  if (!window.snap) {
    throw new Error('Midtrans Snap belum siap.')
  }

  const namaPaket = typeof paket === 'string' ? paket : paket?.nama || 'Premium'
  activePaymentInfo.value = {
    orderId: kodeTransaksi,
    snapToken,
    packageName: namaPaket,
    durasi: typeof paket === 'object' ? paket?.durasi || '' : activePaymentInfo.value?.durasi || '',
    harga: typeof paket === 'object' ? paket?.harga || 0 : activePaymentInfo.value?.harga || 0,
  }

  showPaymentModal.value = true
  await nextTick()

  const container = document.getElementById('premium-snap-container')
  if (container) {
    container.innerHTML = ''
  }

  const embedFn = typeof window.snap.embed === 'function' ? window.snap.embed : window.snap.pay
  embedFn(snapToken, {
    embedId: 'premium-snap-container',
    onSuccess: async function () {
      try {
        const paid = await syncPremiumOrder(kodeTransaksi, namaPaket)
        showPaymentModal.value = false
        if (!paid) {
          paymentNotice.value = {
            type: 'pending',
            orderId: kodeTransaksi,
            snapToken,
            packageName: namaPaket,
            title: 'Memverifikasi Pembayaran Premium...',
            message:
              'Pembayaran diterima. Klik "Cek Status Pembayaran" jika status Premium belum langsung aktif.',
          }
        }
      } catch (err) {
        console.error('Gagal menyinkronkan status Premium:', err)
        showPaymentModal.value = false
        errorMessage.value = 'Gagal memverifikasi status Premium ke server.'
      } finally {
        loadingPackage.value = null
      }
    },

    onPending: function () {
      paymentNotice.value = {
        type: 'pending',
        orderId: kodeTransaksi,
        snapToken,
        packageName: namaPaket,
        title: 'Menunggu Pembayaran Sandbox',
        message:
          'Selesaikan pembayaran QRIS / Virtual Account pada Midtrans Sandbox Simulator, lalu klik "Cek Status Pembayaran" untuk mengaktifkan Premium.',
      }
      loadingPackage.value = null
    },

    onError: function () {
      showPaymentModal.value = false
      paymentNotice.value = {
        type: 'error',
        orderId: kodeTransaksi,
        packageName: namaPaket,
        title: 'Pembayaran Gagal',
        message: 'Pembayaran Midtrans Sandbox gagal diproses. Silakan pilih paket dan coba kembali.',
      }
      loadingPackage.value = null
    },

    onClose: function () {
      showPaymentModal.value = false
      if (!paymentNotice.value || paymentNotice.value.type !== 'success') {
        paymentNotice.value = {
          type: 'pending',
          orderId: kodeTransaksi,
          snapToken,
          packageName: namaPaket,
          title: 'Jendela Pembayaran Ditutup',
          message:
            'Kamu dapat membuka kembali jendela QR/VA pembayaran atau mengecek status jika sudah menyelesaikan pembayaran di Midtrans Sandbox.',
        }
      }
      loadingPackage.value = null
    },
  })
}

function closePaymentModal() {
  showPaymentModal.value = false
  loadingPackage.value = null
  if (activePaymentInfo.value && (!paymentNotice.value || paymentNotice.value.type !== 'success')) {
    paymentNotice.value = {
      type: 'pending',
      orderId: activePaymentInfo.value.orderId,
      snapToken: activePaymentInfo.value.snapToken,
      packageName: activePaymentInfo.value.packageName,
      title: 'Menunggu Penyelesaian Pembayaran',
      message:
        'Kamu dapat membuka kembali jendela QR/VA pembayaran atau klik "Cek Status Pembayaran" setelah membayar di Simulator Sandbox.',
    }
  }
}

function reopenSnapPayment() {
  if (!paymentNotice.value?.snapToken) return
  openSnapPopup(
    paymentNotice.value.snapToken,
    paymentNotice.value.orderId,
    paymentNotice.value.packageName,
  )
}

async function pilihPaket(paket) {
  if (loadingPackage.value !== null) return

  errorMessage.value = ''
  paymentNotice.value = null
  loadingPackage.value = paket.id_paket

  try {
    const token = getToken()

    if (!token) {
      throw new Error('Silakan masuk ke akun TripMate terlebih dahulu untuk berlangganan Premium.')
    }

    await loadSnapScript()

    const response = await fetch(`${API_URL}/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        id_paket: paket.id_paket,
      }),
    })

    const data = await response.json()

    if (!response.ok) {
      throw new Error(data.message || 'Gagal membuat transaksi Premium.')
    }

    const snapToken = data.data?.snap_token
    const kodeTransaksi = data.data?.kode_transaksi

    if (!snapToken) {
      throw new Error('Snap token tidak ditemukan.')
    }

    await openSnapPopup(snapToken, kodeTransaksi, paket)
    loadingPackage.value = null
  } catch (error) {
    errorMessage.value = error.message
    console.error('Error transaksi Premium:', error)
    loadingPackage.value = null
  }
}

async function fetchPremiumStatus() {
  const token = getToken()
  if (!token) {
    premiumStatus.value = { isPremium: false, expiresAt: null }
    return
  }

  try {
    const response = await fetch(`${API_URL}/status`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!response.ok) return
    const result = await response.json()
    premiumStatus.value = {
      isPremium: Boolean(result.isPremium),
      expiresAt: result.subscription?.tanggal_berakhir || null,
    }
  } catch {
    // Abaikan jika gagal memuat status
  }
}

onMounted(() => {
  fetchPackages()
  fetchPremiumStatus()
})
</script>

<style scoped>
.premium-page {
  min-height: 100vh;
  background: #f1f6fd;
  color: #24344d;
  padding-bottom: 70px;
}

/* HERO */

.premium-hero {
  max-width: 1200px;
  margin: 0 auto;
  padding: 75px 60px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 40px;
  background: linear-gradient(135deg, #e1efff, #f5f9ff);
  border-radius: 0 0 35px 35px;
  box-sizing: border-box;
}

.hero-content {
  max-width: 620px;
}

.premium-tag {
  display: inline-block;
  background: #d0e6ff;
  color: #2878d0;
  padding: 9px 16px;
  border-radius: 30px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.5px;
}

.premium-hero h1 {
  font-size: 42px;
  line-height: 1.25;
  margin: 22px 0;
  color: #2878d0;
}

.premium-hero p {
  color: #64748b;
  font-size: 16px;
  line-height: 1.8;
  max-width: 550px;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  margin-top: 22px;
}

.hero-button {
  display: inline-block;
  background: #3784e5;
  color: white;
  text-decoration: none;
  padding: 14px 25px;
  border-radius: 12px;
  font-weight: 700;
  transition: 0.2s;
}

.hero-button:hover {
  background: #2469bb;
  transform: translateY(-2px);
}

.hero-secondary-link {
  color: #2878d0;
  font-size: 14px;
  font-weight: 700;
  text-decoration: none;
  padding: 10px 4px;
  border-bottom: 2px solid transparent;
  transition: 0.2s;
}

.hero-secondary-link:hover {
  border-bottom-color: #2878d0;
}

.active-premium-banner {
  max-width: 1100px;
  margin: 30px auto 0;
  padding: 20px 26px;
  border-radius: 18px;
  background: linear-gradient(135deg, #ecfdf5, #eff6ff);
  border: 1px solid #a7f3d0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  box-sizing: border-box;
}

.active-premium-content {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
}

.active-premium-badge {
  display: inline-block;
  padding: 6px 14px;
  border-radius: 999px;
  background: #059669;
  color: #ffffff;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.06em;
}

.active-premium-banner h3 {
  margin: 0 0 4px;
  font-size: 17px;
  color: #1e3a5f;
}

.active-premium-banner p {
  margin: 0;
  font-size: 14px;
  color: #475569;
  line-height: 1.6;
}

.hero-decoration {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20px;
  min-width: 220px;
}

.decoration-circle {
  width: 220px;
  height: 220px;
  border-radius: 50%;
  background: linear-gradient(135deg, #3784e5, #77b8ff);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 20px 40px rgba(55, 132, 229, 0.2);
}

.plane-icon {
  font-size: 90px;
  color: white;
  transform: rotate(-15deg);
}

.decoration-text {
  display: flex;
  flex-direction: column;
  align-items: center;
  color: #2878d0;
  font-weight: 700;
  font-size: 16px;
}

/* SECTION HEADING */

.section-heading {
  text-align: center;
  max-width: 700px;
  margin: 0 auto 40px;
}

.section-tag {
  font-size: 12px;
  font-weight: 800;
  color: #3784e5;
  letter-spacing: 1.5px;
}

.section-heading h2 {
  color: #2878d0;
  font-size: 30px;
  margin: 14px 0;
}

.section-heading p {
  color: #64748b;
  line-height: 1.7;
}

/* BENEFITS */

.benefit-section {
  max-width: 1100px;
  margin: 75px auto;
  padding: 0 24px;
}

.benefit-grid {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 22px;
}

.benefit-card {
  flex: 0 1 calc((100% - 44px) / 3);
  min-width: 260px;
  box-sizing: border-box;
  background: white;
  padding: 28px 24px;
  border-radius: 18px;
  border: 1px solid #e2eaf5;
  box-shadow: 0 5px 20px rgba(35, 80, 140, 0.05);
  transition: 0.2s;
}

.benefit-card:hover {
  transform: translateY(-4px);
  box-shadow: 0 10px 25px rgba(35, 80, 140, 0.1);
}

.benefit-icon {
  width: 48px;
  height: 48px;
  border-radius: 14px;
  background: #e6f2ff;
  color: #3784e5;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24px;
  font-weight: bold;
  margin-bottom: 20px;
}

.benefit-card h3 {
  font-size: 17px;
  color: #2878d0;
  margin-bottom: 12px;
}

.benefit-card p {
  font-size: 14px;
  color: #64748b;
  line-height: 1.8;
}

/* COMPARE */

.compare-section {
  max-width: 1000px;
  margin: 0 auto 75px;
  padding: 0 24px;
}

.compare-card {
  background: white;
  border-radius: 22px;
  border: 1px solid #e2eaf5;
  box-shadow: 0 8px 25px rgba(35, 80, 140, 0.06);
  overflow: hidden;
}

.compare-table-wrap {
  width: 100%;
  overflow-x: auto;
}

.compare-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}

.compare-table th,
.compare-table td {
  padding: 16px 22px;
  border-bottom: 1px solid #edf2f8;
  vertical-align: middle;
}

.compare-table thead th {
  background: #f8fbff;
  color: #2878d0;
  font-size: 14px;
  font-weight: 800;
}

.compare-table tbody tr:last-child td {
  border-bottom: none;
}

.compare-table .col-center {
  text-align: center;
  width: 120px;
  white-space: nowrap;
}

.compare-table .col-premium {
  background: #f0f7ff;
}

.compare-table thead th.col-premium {
  background: #dbeeff;
  color: #1d5fb8;
}

.compare-feature-name {
  display: block;
  font-size: 14px;
  font-weight: 700;
  color: #24344d;
}

.compare-feature-detail {
  display: block;
  margin-top: 3px;
  font-size: 12.5px;
  color: #64748b;
  line-height: 1.5;
}

.status-yes {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 999px;
  background: #e6f2ff;
  color: #2878d0;
  font-weight: 800;
  font-size: 14px;
}

.status-yes--premium {
  background: #3784e5;
  color: #ffffff;
}

.status-no {
  color: #cbd5e1;
  font-weight: 700;
  font-size: 16px;
}

/* PACKAGE */

.package-section {
  max-width: 1100px;
  margin: 0 auto;
  padding: 0 24px;
}

.premium-container {
  display: flex;
  justify-content: center;
  align-items: stretch;
  flex-wrap: wrap;
  gap: 28px;
}

.premium-card {
  position: relative;
  background: white;
  border-radius: 22px;
  padding: 35px 30px;
  width: 310px;
  box-sizing: border-box;
  box-shadow: 0 8px 25px rgba(35, 80, 140, 0.08);
  border: 1px solid #e2eaf5;
  display: flex;
  flex-direction: column;
  transition:
    transform 0.2s,
    box-shadow 0.2s;
}

.premium-card:hover {
  transform: translateY(-5px);
  box-shadow: 0 12px 30px rgba(35, 80, 140, 0.15);
}

.premium-card.featured {
  border: 2px solid #3784e5;
  transform: translateY(-8px);
}

.premium-card.featured:hover {
  transform: translateY(-12px);
}

.popular-label {
  position: absolute;
  top: -15px;
  left: 50%;
  transform: translateX(-50%);
  background: #3784e5;
  color: white;
  padding: 7px 18px;
  border-radius: 20px;
  font-size: 12px;
  font-weight: bold;
  white-space: nowrap;
}

.package-top h3 {
  font-size: 23px;
  margin: 8px 0;
  color: #2878d0;
}

.duration {
  color: #64748b;
  font-size: 14px;
}

.price {
  display: flex;
  align-items: baseline;
  gap: 5px;
  margin: 25px 0 12px;
  color: #24344d;
}

.currency {
  font-size: 18px;
  font-weight: 600;
}

.amount {
  font-size: 32px;
  font-weight: 800;
}

.description {
  color: #64748b;
  font-size: 14px;
  min-height: 42px;
  line-height: 1.7;
}

.package-divider {
  border-top: 1px solid #e8eef6;
  margin: 20px 0;
}

.features {
  list-style: none;
  padding: 0;
  margin: 10px 0 28px;
  flex-grow: 1;
}

.features li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 17px;
  font-size: 14px;
  color: #475569;
  line-height: 1.6;
}

.check-icon {
  color: #3784e5;
  font-weight: bold;
}

.choose-button {
  width: 100%;
  padding: 14px;
  border: 1px solid #3784e5;
  border-radius: 12px;
  background: white;
  color: #3784e5;
  font-size: 15px;
  font-weight: bold;
  cursor: pointer;
  transition: 0.2s;
}

.choose-button:hover:not(:disabled) {
  background: #eaf3ff;
}

.choose-button:disabled {
  opacity: 0.6;
  cursor: wait;
}

.featuredButton {
  background: #3784e5;
  color: white;
}

.featuredButton:hover:not(:disabled) {
  background: #2469bb;
}

/* PAYMENT NOTE */

.payment-note {
  max-width: 700px;
  margin: 45px auto 0;
  background: white;
  border: 1px solid #e2eaf5;
  border-radius: 16px;
  padding: 22px 26px;
  display: flex;
  gap: 18px;
  align-items: flex-start;
}

.note-icon {
  font-size: 24px;
}

.payment-note strong {
  color: #2878d0;
  font-size: 15px;
}

.payment-note p {
  margin-top: 8px;
  color: #64748b;
  font-size: 13px;
  line-height: 1.7;
}

.error-message {
  text-align: center;
  color: #dc2626;
  margin-top: 20px;
}

/* RESPONSIVE */

@media (max-width: 900px) {
  .premium-hero {
    padding: 55px 35px;
  }

  .premium-hero h1 {
    font-size: 34px;
  }

  .decoration-circle {
    width: 170px;
    height: 170px;
  }

  .plane-icon {
    font-size: 70px;
  }

  .benefit-card {
    flex: 0 1 calc((100% - 22px) / 2);
  }
}

@media (max-width: 768px) {
  .premium-hero {
    flex-direction: column;
    text-align: center;
    padding: 45px 24px;
  }

  .hero-actions {
    justify-content: center;
  }

  .active-premium-banner {
    margin: 24px 16px 0;
  }

  .premium-hero h1 {
    font-size: 30px;
  }

  .premium-hero p {
    font-size: 14px;
  }

  .hero-decoration {
    margin-top: 20px;
  }

  .decoration-circle {
    width: 150px;
    height: 150px;
  }

  .plane-icon {
    font-size: 60px;
  }

  .benefit-section {
    margin: 55px auto;
  }

  .section-heading h2 {
    font-size: 25px;
  }

  .benefit-card {
    flex: 1 1 100%;
  }

  .compare-table th,
  .compare-table td {
    padding: 13px 14px;
  }

  .compare-table .col-center {
    width: 82px;
  }

  .premium-card.featured,
  .premium-card.featured:hover {
    transform: none;
  }

  .premium-container {
    gap: 25px;
  }

  .premium-card {
    width: 100%;
    max-width: 380px;
  }

  .payment-note {
    padding: 20px;
  }
}

.payment-notice {
  max-width: 760px;
  margin: 28px auto 0;
  padding: 20px 24px;
  border-radius: 18px;
  border: 1px solid #d4e4f7;
  background: #ffffff;
  box-shadow: 0 8px 24px rgba(36, 52, 77, 0.06);
}

.payment-notice--success {
  border-color: #86efac;
  background: #f0fdf4;
}

.payment-notice--pending {
  border-color: #fde68a;
  background: #fffbeb;
}

.payment-notice--error {
  border-color: #fecaca;
  background: #fef2f2;
}

.notice-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.notice-badge {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #24344d;
}

.notice-order {
  font-size: 12px;
  font-weight: 600;
  color: #52657d;
}

.notice-title {
  margin: 0 0 6px;
  font-size: 18px;
  font-weight: 700;
  color: #24344d;
}

.notice-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.6;
  color: #475569;
}

.notice-actions {
  margin-top: 16px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.notice-btn-primary {
  padding: 10px 18px;
  border: none;
  border-radius: 10px;
  background: #347bd0;
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.notice-btn-secondary {
  padding: 10px 16px;
  border: 1px solid #347bd0;
  border-radius: 10px;
  background: #ffffff;
  color: #347bd0;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.notice-link {
  font-size: 13px;
  font-weight: 600;
  color: #347bd0;
  text-decoration: underline;
}

.snap-modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(29, 46, 66, 0.65);
  backdrop-filter: blur(4px);
}

.snap-modal-card {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 900px;
  max-height: 92vh;
  overflow: hidden;
  border-radius: 24px;
  background: #f5f9ff;
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.3);
}

.snap-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 24px;
  background: linear-gradient(90deg, #293f58, #347bd0);
  color: #ffffff;
}

.snap-modal-tag {
  margin: 0;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.16em;
  color: #dbeafe;
}

.snap-modal-title {
  margin: 4px 0 0;
  font-size: 20px;
  font-weight: 700;
  color: #ffffff;
}

.snap-modal-close {
  width: 40px;
  height: 40px;
  border: none;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  color: #ffffff;
  font-size: 18px;
  font-weight: 700;
  cursor: pointer;
}

.snap-modal-body {
  display: grid;
  grid-template-columns: 0.9fr 1.1fr;
  gap: 20px;
  padding: 22px;
  overflow-y: auto;
}

.snap-modal-summary {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 18px;
  padding: 20px;
  border-radius: 18px;
  border: 1px solid #dbeafe;
  background: #ffffff;
}

.summary-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 12px;
  border-bottom: 1px solid #f1f5f9;
}

.summary-label {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: #64748b;
}

.summary-code {
  padding: 4px 10px;
  border-radius: 999px;
  background: #eff6ff;
  color: #347bd0;
  font-size: 12px;
  font-weight: 700;
}

.summary-plan {
  margin-top: 14px;
}

.summary-plan h3 {
  margin: 4px 0 2px;
  font-size: 17px;
  color: #24344d;
}

.summary-duration {
  margin: 0;
  font-size: 13px;
  color: #64748b;
}

.summary-total {
  margin-top: 14px;
  padding: 14px;
  border-radius: 14px;
  background: #f5f9ff;
}

.summary-amount {
  margin: 4px 0 0;
  font-size: 24px;
  font-weight: 800;
  color: #347bd0;
}

.summary-guide {
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid #fde68a;
  background: #fffbeb;
  color: #78350f;
  font-size: 12px;
  line-height: 1.55;
}

.summary-guide p {
  margin: 4px 0 0;
}

.summary-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.summary-sim-link {
  display: block;
  padding: 10px 14px;
  border: 1px solid #347bd0;
  border-radius: 10px;
  background: #ffffff;
  color: #347bd0;
  text-align: center;
  text-decoration: none;
  font-size: 13px;
  font-weight: 600;
}

.snap-embed-box {
  min-height: 540px;
  overflow: hidden;
  border-radius: 18px;
  border: 1px solid #dbeafe;
  background: #ffffff;
}

.snap-embed-inner {
  width: 100%;
  min-height: 540px;
}

@media (max-width: 860px) {
  .snap-modal-body {
    grid-template-columns: 1fr;
  }
}
</style>
