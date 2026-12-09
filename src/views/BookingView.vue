<!--
  ============================================================================
  FILE: src/views/BookingView.vue (Halaman Pemesanan Tiket — Route: /booking)
  FUNGSI: Form pengisian data kontak, data penumpang, pengaitan perjalanan
          (opsional), ringkasan tiket, dan modal pembayaran Midtrans Sandbox.
  ============================================================================
-->
<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()
const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')

const flight = ref(null)
const fullName = ref('')
const email = ref('')
const phone = ref('')
const errorMessage = ref('')
const tripLoadError = ref('')

const currentUser = ref(null)
const trips = ref([])
const selectedTripId = ref('')
const loadingTrips = ref(false)
const paymentNotice = ref(null)
const isSyncingPayment = ref(false)
const showPaymentModal = ref(false)
const activePaymentInfo = ref(null)
let pendingBookingRef = null
let snapScriptPromise = null

// Memuat script Midtrans Snap Sandbox (snap.js) ke browser secara dinamis saat dibutuhkan
async function loadSnapScript() {
  if (window.snap) return
  if (snapScriptPromise) return snapScriptPromise

  let clientKey = import.meta.env.VITE_MIDTRANS_CLIENT_KEY
  if (!clientKey) {
    try {
      const cfgRes = await fetch(`${API_ORIGIN}/api/premium/config`)
      const cfgData = await cfgRes.json()
      clientKey = cfgData.clientKey || ''
    } catch {
      clientKey = ''
    }
  }

  if (!clientKey) {
    throw new Error('Client Key Midtrans Sandbox belum dikonfigurasi.')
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

try {
  const savedUser = localStorage.getItem('tripmate-current-user')

  if (savedUser) {
    currentUser.value = JSON.parse(savedUser)
  }

  const savedFlight = localStorage.getItem('tripmate-selected-flight')

  if (savedFlight) {
    flight.value = JSON.parse(savedFlight)
  }
} catch {
  flight.value = null
  currentUser.value = null
}

const passengerNames = ref(
  Array.from({ length: Math.max(1, Number(flight.value?.passengers) || 1) }, () => ''),
)

const formattedPrice = computed(() => {
  if (!flight.value) return ''

  return Number(flight.value.totalPrice || 0).toLocaleString('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  })
})

async function loadTrips() {
  loadingTrips.value = true
  tripLoadError.value = ''

  try {
    const token = localStorage.getItem('tripmate-token')

    if (!token) {
      tripLoadError.value = 'Token login tidak ditemukan. Silakan login kembali.'
      return
    }

    const response = await fetch(`${API_ORIGIN}/api/perjalanan`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })

    const result = await response.json()

    if (!response.ok) {
      throw new Error(result.message || 'Gagal mengambil daftar perjalanan.')
    }

    const tripData = Array.isArray(result)
      ? result
      : Array.isArray(result.data)
        ? result.data
        : Array.isArray(result.perjalanan)
          ? result.perjalanan
          : []

    trips.value = tripData
  } catch (error) {
    tripLoadError.value = error.message || 'Gagal mengambil daftar perjalanan.'
    trips.value = []
  } finally {
    loadingTrips.value = false
  }
}

onMounted(loadTrips)

// Tombol "Konfirmasi Data Pemesanan": mengirim data kontak, penumpang, & tiket ke POST /api/booking
// Jika berhasil, backend menyimpan booking ke MySQL dan mengembalikan snap_token Midtrans Sandbox
async function submitBooking() {
  errorMessage.value = ''

  if (!currentUser.value?.id && !currentUser.value?.email) {
    errorMessage.value = 'Sesi login tidak ditemukan. Silakan login kembali sebelum memesan tiket.'
    return
  }

  if (!flight.value) {
    errorMessage.value = 'Data penerbangan tidak ditemukan. Silakan pilih penerbangan lagi.'
    return
  }

  if (!fullName.value.trim() || !email.value.trim() || !phone.value.trim()) {
    errorMessage.value = 'Nama, email, dan nomor telepon wajib diisi.'
    return
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
    errorMessage.value = 'Masukkan alamat email yang valid.'
    return
  }

  if (!/^[0-9+\-\s()]{8,20}$/.test(phone.value.trim())) {
    errorMessage.value = 'Periksa kembali nomor telepon kamu.'
    return
  }

  if (passengerNames.value.some((name) => !name.trim())) {
    errorMessage.value = 'Nama seluruh penumpang wajib diisi.'
    return
  }

  // Perjalanan bersifat opsional
  const selectedTrip = selectedTripId.value
    ? trips.value.find((trip) => String(trip.id_perjalanan) === String(selectedTripId.value))
    : null

  // Validasi hanya jika pengguna memilih perjalanan
  if (selectedTripId.value && !selectedTrip) {
    errorMessage.value = 'Perjalanan yang dipilih tidak ditemukan. Silakan pilih kembali.'
    return
  }

  try {
    const token = localStorage.getItem('tripmate-token')

    if (!token) {
      errorMessage.value = 'Token login tidak ditemukan. Silakan login kembali.'
      return
    }

    const response = await fetch(`${API_ORIGIN}/api/booking`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        tripId: selectedTrip ? selectedTrip.id_perjalanan : null,
        contact: {
          fullName: fullName.value.trim(),
          email: email.value.trim(),
          phone: phone.value.trim(),
        },
        passengerNames: passengerNames.value.map((name) => name.trim()),
        flight: flight.value,
      }),
    })

    const result = await response.json()

    if (!response.ok) {
      throw new Error(result.message || 'Pemesanan gagal disimpan.')
    }

    const booking = {
      id: result.data.kode_pemesanan,
      databaseId: result.data.id_pemesanan,
      userId: currentUser.value.id || null,
      userEmail: String(currentUser.value.email || '')
        .trim()
        .toLowerCase(),
      tripId: selectedTrip?.id_perjalanan ?? null,
      tripTitle: selectedTrip?.judul ?? null,
      status: result.data.status || 'Simulasi',
      createdAt: new Date().toISOString(),
      contact: {
        fullName: fullName.value.trim(),
        email: email.value.trim(),
        phone: phone.value.trim(),
      },
      passengerNames: passengerNames.value.map((name) => name.trim()),
      flight: flight.value,
    }

    const finalizeBooking = (finalStatus) => {
      booking.status = finalStatus
      const savedBookings = JSON.parse(localStorage.getItem('tripmate-bookings') || '[]')
      const idx = savedBookings.findIndex((b) => b.id === booking.id)
      if (idx >= 0) savedBookings[idx] = booking
      else savedBookings.push(booking)
      localStorage.setItem('tripmate-bookings', JSON.stringify(savedBookings))
      localStorage.setItem('tripmate-latest-booking', JSON.stringify(booking))
      router.push('/booking-confirmation')
    }

    if (result.data.snap_token) {
      await loadSnapScript()
      if (!window.snap) {
        throw new Error('Midtrans Snap belum siap.')
      }

      const kodePemesanan = result.data.kode_pemesanan
      pendingBookingRef = {
        booking,
        kodePemesanan,
        snapToken: result.data.snap_token,
        token,
        finalizeBooking,
      }

      openBookingSnapPopup()
      return
    }

    finalizeBooking(booking.status)
  } catch (error) {
    errorMessage.value = error.message || 'Pemesanan gagal. Periksa koneksi backend kamu.'
  }
}

async function syncBookingPayment(kodePemesanan, token) {
  const syncRes = await fetch(
    `${API_ORIGIN}/api/booking/${encodeURIComponent(kodePemesanan)}/sync-payment`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    },
  )
  const syncData = await syncRes.json().catch(() => ({}))
  return syncRes.ok ? syncData : null
}

// Membuka modal & pop-up pembayaran Midtrans Snap (QRIS / Virtual Account Sandbox)
async function openBookingSnapPopup() {
  if (!pendingBookingRef || !window.snap) return
  const { booking, kodePemesanan, snapToken, token, finalizeBooking } = pendingBookingRef

  activePaymentInfo.value = {
    orderId: kodePemesanan,
    amount: booking.flight?.totalPrice || 0,
    routeLabel: `${booking.flight?.origin || '-'} → ${booking.flight?.destination || '-'}`,
    airlineLabel: `${booking.flight?.airline || 'Penerbangan'} (${booking.flight?.code || '-'})`,
    passengersCount: booking.passengerNames?.length || 1,
    hasReturn: Boolean(booking.flight?.returnFlight),
  }

  showPaymentModal.value = true
  await nextTick()

  const container = document.getElementById('booking-snap-container')
  if (container) {
    container.innerHTML = ''
  }

  const embedFn = typeof window.snap.embed === 'function' ? window.snap.embed : window.snap.pay
  const snapOptions = {
    embedId: 'booking-snap-container',
    onSuccess: async () => {
      let verifiedStatus = 'Pending'
      try {
        const syncData = await syncBookingPayment(kodePemesanan, token)
        if (syncData?.status) verifiedStatus = syncData.status
      } catch (syncErr) {
        console.error('Gagal memverifikasi pembayaran booking:', syncErr)
      }

      showPaymentModal.value = false
      paymentNotice.value = {
        type: 'success',
        orderId: kodePemesanan,
        title: 'Pembayaran Tiket Berhasil!',
        message: 'Pembayaran Sandbox telah diverifikasi. Mengalihkan ke halaman konfirmasi...',
      }
      setTimeout(() => finalizeBooking(verifiedStatus), 1100)
    },
    onPending: () => {
      paymentNotice.value = {
        type: 'pending',
        orderId: kodePemesanan,
        title: 'Menunggu Pembayaran Tiket (Sandbox)',
        message:
          'Selesaikan pembayaran QRIS / Virtual Account pada Midtrans Sandbox Simulator, lalu klik "Cek Status Pembayaran".',
      }
    },
    onError: () => {
      showPaymentModal.value = false
      paymentNotice.value = {
        type: 'error',
        orderId: kodePemesanan,
        title: 'Pembayaran Tiket Gagal',
        message: 'Pembayaran Midtrans Sandbox gagal diproses. Silakan coba lagi.',
      }
    },
    onClose: () => {
      showPaymentModal.value = false
      if (!paymentNotice.value || paymentNotice.value.type !== 'success') {
        paymentNotice.value = {
          type: 'pending',
          orderId: kodePemesanan,
          title: 'Jendela Pembayaran Ditutup',
          message:
            'Pemesanan kamu tercatat sebagai Pending. Buka kembali pembayaran QR/VA atau cek status jika sudah membayar di Midtrans Sandbox.',
        }
      }
    },
  }

  embedFn(snapToken, snapOptions)
}

function closePaymentModal() {
  showPaymentModal.value = false
  if (pendingBookingRef && (!paymentNotice.value || paymentNotice.value.type !== 'success')) {
    paymentNotice.value = {
      type: 'pending',
      orderId: pendingBookingRef.kodePemesanan,
      title: 'Menunggu Penyelesaian Pembayaran',
      message:
        'Pemesanan kamu masih berstatus Pending. Kamu bisa membuka kembali jendela QR/VA atau klik "Cek Status Pembayaran" setelah membayar di Simulator Sandbox.',
    }
  }
}

// Tombol "Cek Status Pembayaran": memanggil POST /api/booking/:kode/sync-payment ke backend
// untuk mengecek status lunas di Midtrans dan memicu email e-konfirmasi jika sudah terbayar
async function checkBookingPaymentStatus() {
  if (!pendingBookingRef || isSyncingPayment.value) return
  isSyncingPayment.value = true
  errorMessage.value = ''

  try {
    const syncData = await syncBookingPayment(
      pendingBookingRef.kodePemesanan,
      pendingBookingRef.token,
    )
    if (syncData?.paid || syncData?.status === 'Terkonfirmasi') {
      showPaymentModal.value = false
      paymentNotice.value = {
        type: 'success',
        orderId: pendingBookingRef.kodePemesanan,
        title: 'Pembayaran Tiket Berhasil!',
        message: 'Pembayaran Sandbox telah terverifikasi. Mengalihkan ke konfirmasi pemesanan...',
      }
      setTimeout(() => pendingBookingRef.finalizeBooking('Terkonfirmasi'), 1100)
    } else {
      paymentNotice.value = {
        type: 'pending',
        orderId: pendingBookingRef.kodePemesanan,
        title: 'Pembayaran Masih Pending',
        message:
          'Status di Midtrans Sandbox masih pending. Selesaikan pembayaran QR/VA di Simulator lalu klik "Cek Status Pembayaran" lagi.',
      }
    }
  } catch (err) {
    errorMessage.value = err.message || 'Gagal memeriksa status pembayaran.'
  } finally {
    isSyncingPayment.value = false
  }
}

function goToPendingConfirmation() {
  if (!pendingBookingRef) return
  pendingBookingRef.finalizeBooking('Pending')
}

function backToDetails() {
  router.push('/flight-details')
}
</script>

<template>
  <main class="min-h-[70vh] bg-[#dceafa] px-5 py-10 sm:px-8">
    <section class="mx-auto max-w-6xl">
      <button
        type="button"
        class="mb-6 font-semibold text-[#347bd0] hover:underline"
        @click="backToDetails"
      >
        ← Kembali ke detail penerbangan
      </button>

      <div class="mb-8">
        <p class="text-sm font-semibold uppercase tracking-widest text-[#347bd0]">
          TripMate · Pemesanan
        </p>

        <h1 class="mt-2 text-3xl font-bold text-[#263951] sm:text-4xl">Form Pemesanan</h1>

        <p class="mt-3 text-[#52657d]">
          Isi data kontak, opsional pilih perjalanan, dan nama penumpang sebelum melanjutkan.
        </p>
      </div>

      <div v-if="!flight" class="rounded-3xl bg-[#f5f9ff] p-8 text-center shadow-sm">
        <h2 class="text-xl font-bold text-[#263951]">Data penerbangan belum tersedia</h2>

        <p class="mt-3 text-[#52657d]">Pilih penerbangan terlebih dahulu sebelum mengisi form.</p>

        <button
          type="button"
          class="mt-6 rounded-xl bg-[#347bd0] px-6 py-3 font-semibold text-white"
          @click="router.push('/flights')"
        >
          Cari Penerbangan
        </button>
      </div>

      <div
        v-else
        class="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(340px,0.9fr)]"
      >
        <!-- Kolom Kiri: Form Pemesanan -->
        <form
          id="booking-form"
          class="space-y-6 rounded-3xl bg-[#f5f9ff] p-6 shadow-sm sm:p-8"
          @submit.prevent="submitBooking"
        >
          <section>
            <h2 class="text-lg font-bold text-[#263951]">Perjalanan yang Dikaitkan (Opsional)</h2>

            <p class="mt-1 text-sm text-[#52657d]">
              Kamu bisa mengaitkan tiket ini dengan perjalanan yang sudah dibuat, atau memesan tiket
              tanpa mengaitkan perjalanan.
            </p>

            <div v-if="loadingTrips" class="mt-4 text-sm text-slate-500">
              Memuat daftar perjalanan...
            </div>

            <div
              v-if="tripLoadError"
              class="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-800"
            >
              {{ tripLoadError }} Kamu tetap bisa memesan tanpa mengaitkan perjalanan.
            </div>

            <label class="mt-4 block">
              <span class="mb-2 block text-sm font-semibold text-[#263951]">
                Pilih perjalanan
              </span>

              <select
                v-model="selectedTripId"
                class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0]"
              >
                <option value="">Tidak ada perjalanan yang dikaitkan</option>

                <option
                  v-for="trip in trips"
                  :key="trip.id_perjalanan"
                  :value="String(trip.id_perjalanan)"
                >
                  {{ trip.judul }} — {{ trip.tujuan_perjalanan }}
                </option>
              </select>
            </label>

            <p
              v-if="!loadingTrips && trips.length === 0 && !tripLoadError"
              class="mt-3 text-sm text-slate-500"
            >
              Belum ada perjalanan. Kamu tetap bisa memesan tiket tanpa mengaitkan perjalanan.
            </p>
          </section>

          <section>
            <h2 class="text-lg font-bold text-[#263951]">Informasi Kontak</h2>

            <div class="mt-4 grid gap-4 sm:grid-cols-2">
              <label class="block sm:col-span-2">
                <span class="mb-2 block text-sm font-semibold text-[#263951]">
                  Nama lengkap pemesan
                </span>

                <input
                  v-model="fullName"
                  type="text"
                  autocomplete="name"
                  required
                  maxlength="100"
                  placeholder="Masukkan nama lengkap"
                  class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0]"
                />
              </label>

              <label class="block">
                <span class="mb-2 block text-sm font-semibold text-[#263951]"> Email aktif </span>

                <input
                  v-model="email"
                  type="email"
                  autocomplete="email"
                  required
                  maxlength="150"
                  placeholder="nama@gmail.com"
                  class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0]"
                />
                <span class="mt-1.5 block text-xs text-slate-500">
                  E-konfirmasi pemesanan tiket akan dikirim ke email ini setelah pembayaran berhasil.
                </span>
              </label>

              <label class="block">
                <span class="mb-2 block text-sm font-semibold text-[#263951]"> Nomor telepon </span>

                <input
                  v-model="phone"
                  type="tel"
                  autocomplete="tel"
                  required
                  maxlength="20"
                  placeholder="Contoh: 081234567890"
                  class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0]"
                />
              </label>
            </div>
          </section>

          <section>
            <h2 class="text-lg font-bold text-[#263951]">Data Penumpang</h2>

            <p class="mt-1 text-sm text-[#52657d]">Masukkan nama setiap penumpang.</p>

            <div class="mt-4 space-y-4">
              <label v-for="(_, index) in passengerNames" :key="index" class="block">
                <span class="mb-2 block text-sm font-semibold text-[#263951]">
                  Penumpang {{ index + 1 }}
                </span>

                <input
                  v-model="passengerNames[index]"
                  type="text"
                  required
                  maxlength="100"
                  :placeholder="`Nama penumpang ${index + 1}`"
                  class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0]"
                />
              </label>
            </div>
          </section>
        </form>

        <!-- Kolom Kanan (Sticky): Ringkasan Penerbangan & Konfirmasi -->
        <aside class="space-y-5 rounded-3xl bg-[#f5f9ff] p-6 shadow-sm sm:p-7 lg:sticky lg:top-24">
          <h2 class="text-xl font-bold text-[#263951]">Ringkasan Penerbangan</h2>

          <!-- Penerbangan pergi -->
          <div class="rounded-2xl border border-slate-200 bg-white p-5">
            <div class="flex flex-wrap justify-between gap-3">
              <div>
                <p class="text-xs font-bold uppercase tracking-wider text-blue-700">
                  Penerbangan pergi
                </p>
                <p class="mt-2 font-bold text-[#263951]">
                  {{ flight.outboundFlight?.airline || flight.airline }}
                </p>
                <p class="mt-1 text-sm text-slate-500">
                  {{ flight.outboundFlight?.code || flight.code }}
                </p>
              </div>
              <p class="text-sm font-semibold text-[#347bd0]">
                {{ flight.outboundFlight?.departureDate || flight.departureDate }}
              </p>
            </div>

            <div class="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
              <div>
                <p class="text-xl font-bold text-[#263951]">
                  {{ flight.outboundFlight?.departure || flight.departure }}
                </p>
                <p class="text-sm text-slate-500">
                  {{ flight.outboundFlight?.origin || flight.origin }}
                </p>
              </div>

              <span class="text-xl text-[#347bd0]">→</span>

              <div class="text-right">
                <p class="text-xl font-bold text-[#263951]">
                  {{ flight.outboundFlight?.arrival || flight.arrival }}
                </p>
                <p class="text-sm text-slate-500">
                  {{ flight.outboundFlight?.destination || flight.destination }}
                </p>
              </div>
            </div>

            <div class="mt-5 border-t border-slate-200 pt-4">
              <p class="text-sm text-slate-500">{{ flight.passengers }} penumpang</p>
              <p class="mt-1 font-semibold text-[#347bd0]">
                Harga pergi:
                {{
                  Number(
                    flight.outboundPrice ??
                      flight.outboundFlight?.totalPrice ??
                      flight.totalPrice ??
                      0,
                  ).toLocaleString('id-ID', {
                    style: 'currency',
                    currency: 'IDR',
                    maximumFractionDigits: 0,
                  })
                }}
              </p>
            </div>
          </div>

          <!-- Penerbangan pulang (hanya tampil jika tiket pulang-pergi dipilih) -->
          <div
            v-if="flight.returnFlight"
            class="rounded-2xl border border-slate-200 bg-white p-5"
          >
            <div class="flex flex-wrap justify-between gap-3">
              <div>
                <p class="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  Penerbangan pulang
                </p>
                <p class="mt-2 font-bold text-[#263951]">{{ flight.returnFlight.airline }}</p>
                <p class="mt-1 text-sm text-slate-500">{{ flight.returnFlight.code }}</p>
              </div>
              <p class="text-sm font-semibold text-emerald-700">
                {{ flight.returnFlight.departureDate || flight.returnDate }}
              </p>
            </div>

            <div class="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
              <div>
                <p class="text-xl font-bold text-[#263951]">{{ flight.returnFlight.departure }}</p>
                <p class="text-sm text-slate-500">{{ flight.returnFlight.origin }}</p>
              </div>

              <span class="text-xl text-emerald-700">→</span>

              <div class="text-right">
                <p class="text-xl font-bold text-[#263951]">{{ flight.returnFlight.arrival }}</p>
                <p class="text-sm text-slate-500">{{ flight.returnFlight.destination }}</p>
              </div>
            </div>

            <div class="mt-5 border-t border-slate-200 pt-4">
              <p class="font-semibold text-emerald-700">
                Harga pulang:
                {{
                  Number(flight.returnPrice ?? flight.returnFlight?.totalPrice ?? 0).toLocaleString(
                    'id-ID',
                    { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 },
                  )
                }}
              </p>
            </div>
          </div>

          <!-- Total harga -->
          <div class="rounded-2xl border border-blue-100 bg-blue-50 p-5">
            <div class="flex items-center justify-between gap-4">
              <span class="font-semibold text-[#263951]">Total harga simulasi</span>
              <span class="text-xl font-bold text-[#347bd0]">{{ formattedPrice }}</span>
            </div>
          </div>

          <div
            v-if="paymentNotice"
            role="status"
            class="rounded-2xl border p-5 text-sm"
            :class="
              paymentNotice.type === 'success'
                ? 'border-green-200 bg-green-50 text-green-800'
                : paymentNotice.type === 'pending'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-red-200 bg-red-50 text-red-700'
            "
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="font-bold">{{ paymentNotice.title }}</p>
              <span v-if="paymentNotice.orderId" class="text-xs font-semibold opacity-80">
                Kode: {{ paymentNotice.orderId }}
              </span>
            </div>
            <p class="mt-1 leading-6">{{ paymentNotice.message }}</p>

            <div v-if="paymentNotice.type === 'pending'" class="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                class="rounded-lg bg-[#347bd0] px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                @click="openBookingSnapPopup"
              >
                Buka Pembayaran QR / VA
              </button>
              <button
                type="button"
                :disabled="isSyncingPayment"
                class="rounded-lg border border-[#347bd0] bg-white px-4 py-2 text-xs font-semibold text-[#347bd0] hover:bg-blue-50 disabled:opacity-60"
                @click="checkBookingPaymentStatus"
              >
                {{ isSyncingPayment ? 'Memeriksa...' : 'Cek Status Pembayaran' }}
              </button>
              <button
                type="button"
                class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                @click="goToPendingConfirmation"
              >
                Lihat Konfirmasi
              </button>
              <a
                href="https://simulator.sandbox.midtrans.com/"
                target="_blank"
                rel="noopener noreferrer"
                class="self-center text-xs font-semibold text-[#347bd0] underline"
              >
                Simulator Sandbox Midtrans ↗
              </a>
            </div>
          </div>

          <p v-if="errorMessage" role="alert" class="rounded-xl bg-red-50 p-4 text-sm text-red-700">
            {{ errorMessage }}
          </p>

          <p class="rounded-xl bg-amber-50 p-4 text-xs leading-5 text-amber-800">
            Pembayaran tiket menggunakan Midtrans Sandbox (bukan pembelian tiket sungguhan ke
            maskapai).
          </p>

          <button
            type="submit"
            form="booking-form"
            :disabled="loadingTrips"
            class="w-full rounded-xl bg-[#347bd0] px-6 py-3 font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Konfirmasi Data Pemesanan
          </button>
        </aside>
      </div>
    </section>

    <!-- MODAL PEMBAYARAN MIDTRANS SANDBOX BERTEMA TRIPMATE -->
    <div
      v-if="showPaymentModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-[#1d2e42]/65 p-4 backdrop-blur-sm"
    >
      <div
        class="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-[#f5f9ff] shadow-2xl"
      >
        <div
          class="flex items-center justify-between gap-4 bg-gradient-to-r from-[#293f58] to-[#347bd0] px-6 py-5 text-white"
        >
          <div>
            <p class="text-xs font-bold uppercase tracking-[0.2em] text-blue-100">
              TripMate · Pembayaran Aman Sandbox
            </p>
            <h2 class="mt-1 text-xl font-bold sm:text-2xl">Pembayaran Tiket Penerbangan</h2>
          </div>

          <button
            type="button"
            aria-label="Tutup jendela pembayaran"
            class="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-lg font-bold text-white transition hover:bg-white/25"
            @click="closePaymentModal"
          >
            ✕
          </button>
        </div>

        <div class="grid flex-1 grid-cols-1 gap-6 overflow-y-auto p-5 sm:p-6 lg:grid-cols-[0.9fr_1.1fr]">
          <div class="flex flex-col justify-between gap-5 rounded-2xl border border-blue-100 bg-white p-5">
            <div class="space-y-4">
              <div class="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <span class="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Kode Pemesanan
                </span>
                <span class="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-[#347bd0]">
                  {{ activePaymentInfo?.orderId }}
                </span>
              </div>

              <div>
                <p class="text-xs text-slate-500">Rute Penerbangan</p>
                <p class="mt-1 font-bold text-[#263951]">{{ activePaymentInfo?.routeLabel }}</p>
                <p class="mt-1 text-sm text-slate-500">
                  {{ activePaymentInfo?.airlineLabel }} · {{ activePaymentInfo?.passengersCount }}
                  penumpang{{ activePaymentInfo?.hasReturn ? ' (PP)' : '' }}
                </p>
              </div>

              <div class="rounded-xl bg-[#f5f9ff] p-4">
                <p class="text-xs text-slate-500">Total Pembayaran</p>
                <p class="mt-1 text-2xl font-extrabold text-[#347bd0]">
                  {{
                    Number(activePaymentInfo?.amount || 0).toLocaleString('id-ID', {
                      style: 'currency',
                      currency: 'IDR',
                      maximumFractionDigits: 0,
                    })
                  }}
                </p>
              </div>

              <div class="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs leading-5 text-amber-900">
                <p class="font-bold">Panduan Pembayaran Sandbox:</p>
                <p class="mt-1">
                  Pilih metode QRIS atau Virtual Account di samping, lalu selesaikan uji bayar
                  melalui Simulator Sandbox Midtrans. Setelah lunas, klik tombol
                  <strong>Cek Status Pembayaran</strong> di bawah.
                </p>
              </div>
            </div>

            <div class="space-y-2.5">
              <button
                type="button"
                :disabled="isSyncingPayment"
                class="w-full rounded-xl bg-[#347bd0] px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
                @click="checkBookingPaymentStatus"
              >
                {{ isSyncingPayment ? 'Memverifikasi Pembayaran...' : '✓ Cek Status Pembayaran' }}
              </button>

              <a
                href="https://simulator.sandbox.midtrans.com/"
                target="_blank"
                rel="noopener noreferrer"
                class="block w-full rounded-xl border border-[#347bd0] bg-white px-4 py-2.5 text-center text-sm font-semibold text-[#347bd0] transition hover:bg-blue-50"
              >
                Buka Simulator Sandbox Midtrans ↗
              </a>
            </div>
          </div>

          <div
            class="flex min-h-[540px] flex-col overflow-hidden rounded-2xl border border-blue-100 bg-white shadow-inner"
          >
            <div id="booking-snap-container" class="h-full min-h-[540px] w-full"></div>
          </div>
        </div>
      </div>
    </div>
  </main>
</template>
