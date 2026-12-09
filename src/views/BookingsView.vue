<!--
  ============================================================================
  FILE: src/views/BookingsView.vue (Riwayat Pemesanan — Route: /bookings)
  FUNGSI: Menampilkan seluruh riwayat tiket yang pernah dipesan pengguna,
          detail penumpang, tombol Lanjutkan Pembayaran (jika masih Pending),
          dan pintasan ke Rencana Perjalanan / Daftar Perlengkapan.
  ============================================================================
-->
<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()
const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')

const bookings = ref([])
const errorMessage = ref('')
const currentUser = ref(null)
const loading = ref(false)
const expandedBooking = ref(null)

// State untuk melanjutkan pembayaran Sandbox & notifikasi UI
const paymentNotice = ref(null)
const resumingBookingId = ref(null)
const isSyncingPayment = ref(false)
const showPaymentModal = ref(false)
const activePaymentInfo = ref(null)
let snapScriptPromise = null

const sortedBookings = computed(() => {
  return [...bookings.value].sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime(),
  )
})

function formatPrice(price) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number(price) || 0)
}

function formatDate(date) {
  if (!date) return '-'

  const parsedDate = new Date(date)

  if (Number.isNaN(parsedDate.getTime())) return date

  return parsedDate.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function formatDateTime(date) {
  if (!date) return '-'

  const parsedDate = new Date(date)

  if (Number.isNaN(parsedDate.getTime())) return date

  return parsedDate.toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

// Format waktu penerbangan tanpa menggeser jam dari nilai datetime database.
function getTimezoneLabel(airportText) {
  // Ambil kode IATA yang ditulis di dalam tanda kurung, misalnya (DPS).
  const match = String(airportText || '').match(/\(([A-Z]{3})\)/)
  const code = match?.[1]

  // Zona waktu bandara Indonesia.
  const timezoneByCode = {
    // WIB
    CGK: 'WIB',
    HLP: 'WIB',
    BDG: 'WIB',
    JOG: 'WIB',
    YIA: 'WIB',
    SOC: 'WIB',
    SRG: 'WIB',
    SUB: 'WIB',
    MLG: 'WIB',
    KNO: 'WIB',
    PLM: 'WIB',
    PKU: 'WIB',
    PDG: 'WIB',
    BTH: 'WIB',
    TKG: 'WIB',
    // WITA
    DPS: 'WITA',
    UPG: 'WITA',
    BPN: 'WITA',
    BDJ: 'WITA',
    TRK: 'WITA',
    MDC: 'WITA',
    KDI: 'WITA',
    LOP: 'WITA',
    KOE: 'WITA',
    LBJ: 'WITA',
    BMU: 'WITA',
    TTE: 'WIT',
    // WIT
    AMQ: 'WIT',
    DJJ: 'WIT',
    SOQ: 'WIT',
    TIM: 'WIT',
    MKQ: 'WIT',
    BIK: 'WIT',
    PLW: 'WITA',
    // Beberapa bandara luar negeri (singkatan zona waktu)
    KUL: 'MYT',
    SIN: 'SGT',
    HKG: 'HKT',
    NRT: 'JST',
    KIX: 'JST',
    ICN: 'KST',
    DXB: 'GST',
    DOH: 'AST',
  }

  return timezoneByCode[code] || ''
}

function formatFlightDateTime(date, airportText) {
  if (!date) return '-'
  const raw = String(date)
  const normalized = raw.replace('T', ' ')
  const datePart = normalized.slice(0, 10)
  const timePart = normalized.slice(11, 16)

  const parsedDate = new Date(`${datePart}T12:00:00`)
  const displayDate = Number.isNaN(parsedDate.getTime())
    ? datePart
    : parsedDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })

  const timezone = getTimezoneLabel(airportText)
  return `${displayDate}, ${timePart}${timezone ? ` ${timezone}` : ''}`
}

function formatFlightDuration(duration) {
  if (duration === null || duration === undefined || duration === '') return '-'
  const minutes = Number(duration)
  if (!Number.isFinite(minutes)) return String(duration)
  const hours = Math.floor(minutes / 60)
  const remaining = minutes % 60
  if (hours && remaining) return `${hours} jam ${remaining} menit`
  if (hours) return `${hours} jam`
  return `${remaining} menit`
}

async function loadBookings() {
  errorMessage.value = ''
  bookings.value = []
  expandedBooking.value = null
  loading.value = true

  const token = localStorage.getItem('tripmate-token')
  const savedUser = localStorage.getItem('tripmate-current-user')

  if (!token) {
    loading.value = false
    router.replace('/login')
    return
  }

  if (savedUser) {
    try {
      currentUser.value = JSON.parse(savedUser)
    } catch {
      currentUser.value = null
    }
  }

  try {
    const response = await fetch(`${API_ORIGIN}/api/history`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })

    const result = await response.json()

    if (!response.ok || !result.success) {
      errorMessage.value = result.message || 'Gagal mengambil riwayat pemesanan.'
      return
    }

    bookings.value = (result.data || []).map((item) => ({
      id: item.kode_pemesanan,
      bookingId: item.id_pemesanan,
      tripId: item.id_perjalanan,
      status: item.status,
      createdAt: item.tanggal_pemesanan,

      contact: {
        fullName: item.nama_penumpang || '-',
      },

      passengerNames: item.nama_penumpang ? item.nama_penumpang.split(', ').filter(Boolean) : [],

      flight: {
        airline: item.maskapai,
        code: item.kode_penerbangan,
        origin: item.bandara_keberangkatan,
        destination: item.bandara_kedatangan,
        departureDate: item.waktu_keberangkatan,
        arrivalDate: item.waktu_kedatangan,
        duration: item.durasi,
        price: item.harga,
        currency: item.kode_mata_uang,
      },

      returnFlight: item.id_penerbangan_pulang
        ? {
            airline: item.maskapai_pulang,
            code: item.kode_penerbangan_pulang,
            origin: item.bandara_keberangkatan_pulang,
            destination: item.bandara_kedatangan_pulang,
            departureDate: item.waktu_keberangkatan_pulang,
            arrivalDate: item.waktu_kedatangan_pulang,
            duration: item.durasi_pulang,
            price: item.harga_pulang,
            currency: item.kode_mata_uang_pulang,
          }
        : null,

      totalPrice: item.total_harga,
    }))
  } catch (error) {
    console.error('History error:', error)
    errorMessage.value = 'Tidak dapat terhubung ke server.'
  } finally {
    loading.value = false
  }
}

function openBooking(bookingId) {
  expandedBooking.value = expandedBooking.value === bookingId ? null : bookingId
}

function buildSelectedFlightFromBooking(booking) {
  const depRaw = String(booking.flight?.departureDate || '').replace('T', ' ')
  const arrRaw = String(booking.flight?.arrivalDate || '').replace('T', ' ')
  const outboundDate = depRaw.slice(0, 10)
  const outboundDepTime = depRaw.slice(11, 16)
  const outboundArrTime = arrRaw.slice(11, 16)

  const outboundFlight = {
    airline: booking.flight?.airline || 'Maskapai',
    code: booking.flight?.code || '-',
    origin: booking.flight?.origin || '',
    destination: booking.flight?.destination || '',
    departureDate: outboundDate,
    departure: outboundDepTime,
    arrival: outboundArrTime,
    duration: booking.flight?.duration || '',
    price: Number(booking.flight?.price || 0),
  }

  let returnFlight = null
  if (booking.returnFlight) {
    const retDepRaw = String(booking.returnFlight.departureDate || '').replace('T', ' ')
    const retArrRaw = String(booking.returnFlight.arrivalDate || '').replace('T', ' ')
    returnFlight = {
      airline: booking.returnFlight.airline || 'Maskapai',
      code: booking.returnFlight.code || '-',
      origin: booking.returnFlight.origin || '',
      destination: booking.returnFlight.destination || '',
      departureDate: retDepRaw.slice(0, 10),
      departure: retDepRaw.slice(11, 16),
      arrival: retArrRaw.slice(11, 16),
      duration: booking.returnFlight.duration || '',
      price: Number(booking.returnFlight.price || 0),
    }
  }

  return {
    ...outboundFlight,
    outboundFlight,
    returnFlight,
    returnDate: returnFlight?.departureDate || '',
    totalPrice: Number(booking.totalPrice || 0),
    passengers: booking.passengerNames?.length || 1,
    selectedAt: new Date().toISOString(),
    sourceBookingId: booking.id || '',
  }
}

function goToItineraryFromBooking(booking) {
  const selectedFlight = buildSelectedFlightFromBooking(booking)
  localStorage.setItem('tripmate-selected-flight', JSON.stringify(selectedFlight))

  if (booking.tripId) {
    router.push({
      path: '/itinerary',
      query: { tripId: String(booking.tripId) },
    })
    return
  }

  router.push({
    path: '/itinerary',
    query: {
      fromBooking: 'true',
      ...(booking.id ? { bookingId: String(booking.id) } : {}),
      ...(selectedFlight.departureDate ? { startDate: selectedFlight.departureDate } : {}),
      ...(selectedFlight.returnDate ? { endDate: selectedFlight.returnDate } : {}),
    },
  })
}

function goToPackingListFromBooking(booking) {
  const selectedFlight = buildSelectedFlightFromBooking(booking)
  localStorage.setItem('tripmate-selected-flight', JSON.stringify(selectedFlight))

  if (booking.tripId) {
    router.push({
      path: '/packing-list',
      query: { tripId: String(booking.tripId) },
    })
    return
  }

  let duration = 3
  if (selectedFlight.departureDate && selectedFlight.returnDate) {
    const start = new Date(`${selectedFlight.departureDate}T12:00:00`)
    const end = new Date(`${selectedFlight.returnDate}T12:00:00`)
    const calc = Math.round((end - start) / 86400000) + 1
    if (Number.isInteger(calc) && calc >= 1 && calc <= 90) {
      duration = calc
    }
  }

  router.push({
    path: '/packing-list',
    query: {
      fromBooking: 'true',
      ...(booking.id ? { bookingId: String(booking.id) } : {}),
      destination: selectedFlight.destination || '',
      duration: String(duration),
    },
  })
}

async function loadSnapScript() {
  if (window.snap) return
  if (snapScriptPromise) return snapScriptPromise

  let clientKey = import.meta.env.VITE_MIDTRANS_CLIENT_KEY
  if (!clientKey) {
    const cfgRes = await fetch(`${API_ORIGIN}/api/premium/config`)
    const cfgData = await cfgRes.json()
    clientKey = cfgData.clientKey || ''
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

async function syncBookingStatus(kodePemesanan) {
  const token = localStorage.getItem('tripmate-token')
  if (!token || !kodePemesanan) return null

  const res = await fetch(
    `${API_ORIGIN}/api/booking/${encodeURIComponent(kodePemesanan)}/sync-payment`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    },
  )
  const data = await res.json().catch(() => ({}))
  return res.ok ? data : null
}

async function checkActivePaymentStatus(kodeOverride = null) {
  const orderId = kodeOverride || activePaymentInfo.value?.orderId
  if (!orderId || isSyncingPayment.value) return
  isSyncingPayment.value = true
  errorMessage.value = ''

  try {
    const syncData = await syncBookingStatus(orderId)
    if (syncData?.paid || syncData?.status === 'Terkonfirmasi') {
      showPaymentModal.value = false
      paymentNotice.value = {
        type: 'success',
        orderId,
        title: 'Pembayaran Tiket Berhasil!',
        message: 'Pembayaran Sandbox telah diverifikasi. Status pemesanan kini Terkonfirmasi.',
      }
      await loadBookings()
    } else {
      paymentNotice.value = {
        type: 'pending',
        orderId,
        title: 'Pembayaran Masih Pending',
        message:
          'Status di Midtrans Sandbox masih pending. Selesaikan pembayaran QR/VA di Simulator lalu klik "Cek Status Pembayaran" kembali.',
      }
    }
  } catch (err) {
    errorMessage.value = err.message || 'Gagal memeriksa status pembayaran.'
  } finally {
    isSyncingPayment.value = false
  }
}

async function resumeBookingPayment(booking) {
  if (resumingBookingId.value !== null) return
  const token = localStorage.getItem('tripmate-token')
  if (!token) {
    router.replace('/login')
    return
  }

  resumingBookingId.value = booking.bookingId
  errorMessage.value = ''
  paymentNotice.value = null

  try {
    const res = await fetch(
      `${API_ORIGIN}/api/booking/${encodeURIComponent(booking.id)}/resume-payment`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
    )
    const data = await res.json().catch(() => ({}))

    if (!res.ok || !data.success) {
      throw new Error(data.message || 'Gagal melanjutkan pembayaran.')
    }

    if (data.alreadyPaid) {
      paymentNotice.value = {
        type: 'success',
        orderId: data.kode_pemesanan,
        title: 'Pembayaran Sudah Terkonfirmasi!',
        message: data.message || 'Status pemesanan telah diperbarui menjadi Terkonfirmasi.',
      }
      await loadBookings()
      return
    }

    await loadSnapScript()
    if (!window.snap) {
      throw new Error('Midtrans Snap belum siap.')
    }

    activePaymentInfo.value = {
      orderId: data.kode_pemesanan,
      snapToken: data.snap_token,
      amount: data.total_harga ?? booking.totalPrice,
      routeLabel: `${booking.flight?.origin || '-'} → ${booking.flight?.destination || '-'}`,
      airlineLabel: `${booking.flight?.airline || 'Penerbangan'} (${booking.flight?.code || '-'})`,
      passengersCount: booking.passengerNames?.length || 1,
      hasReturn: Boolean(booking.returnFlight),
    }

    await loadBookings()
    showPaymentModal.value = true
    await nextTick()

    const container = document.getElementById('history-snap-container')
    if (container) container.innerHTML = ''

    const embedFn = typeof window.snap.embed === 'function' ? window.snap.embed : window.snap.pay
    embedFn(data.snap_token, {
      embedId: 'history-snap-container',
      onSuccess: async () => {
        await checkActivePaymentStatus(data.kode_pemesanan)
      },
      onPending: () => {
        paymentNotice.value = {
          type: 'pending',
          orderId: data.kode_pemesanan,
          title: 'Menunggu Pembayaran Sandbox',
          message:
            'Selesaikan pembayaran QRIS / Virtual Account di Simulator Sandbox Midtrans lalu klik "Cek Status Pembayaran".',
        }
      },
      onError: () => {
        showPaymentModal.value = false
        paymentNotice.value = {
          type: 'error',
          orderId: data.kode_pemesanan,
          title: 'Pembayaran Gagal',
          message: 'Pembayaran Midtrans Sandbox gagal diproses. Kamu bisa mencoba lagi kapan saja.',
        }
      },
      onClose: () => {
        showPaymentModal.value = false
      },
    })
  } catch (err) {
    errorMessage.value = err.message || 'Gagal membuka pembayaran Sandbox.'
  } finally {
    resumingBookingId.value = null
  }
}

function closePaymentModal() {
  showPaymentModal.value = false
}

onMounted(loadBookings)
</script>

<template>
  <main class="min-h-screen bg-[#dceafa] px-4 py-10 sm:px-6 lg:px-8">
    <div class="mx-auto max-w-6xl">
      <!-- HEADER -->
      <div class="mb-8">
        <p class="mb-2 text-sm font-semibold uppercase tracking-widest text-[#347bd0]">TripMate</p>

        <h1 class="text-3xl font-bold text-[#263951] sm:text-4xl">Informasi Pemesanan</h1>

        <p class="mt-3 text-slate-600">
          Lihat kembali riwayat tiket penerbangan yang sudah kamu pesan.
        </p>
      </div>

      <!-- PAYMENT NOTICE -->
      <div
        v-if="paymentNotice"
        role="status"
        class="mb-6 rounded-2xl border p-4 text-sm"
        :class="
          paymentNotice.type === 'success'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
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
        <p class="mt-1">{{ paymentNotice.message }}</p>
      </div>

      <!-- ERROR -->
      <div
        v-if="errorMessage"
        class="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
      >
        {{ errorMessage }}
      </div>

      <!-- LOADING -->
      <div
        v-else-if="loading"
        class="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center shadow-sm"
      >
        <div class="mb-4 text-4xl">✈️</div>

        <h2 class="text-xl font-bold text-slate-900">Memuat Riwayat Pemesanan</h2>

        <p class="mt-2 text-sm text-slate-500">Sedang mengambil data pemesanan kamu.</p>
      </div>

      <!-- EMPTY -->
      <div
        v-else-if="sortedBookings.length === 0"
        class="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center shadow-sm"
      >
        <div
          class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-blue-50 text-3xl"
        >
          ✈️
        </div>

        <h2 class="text-xl font-bold text-slate-900">Belum Ada Pemesanan</h2>

        <p class="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">
          Belum ada pemesanan yang tercatat untuk akun kamu. Pemesanan baru akan muncul di halaman
          ini setelah berhasil dibuat.
        </p>

        <button
          type="button"
          class="mt-6 rounded-xl bg-blue-600 px-5 py-3 font-semibold text-white transition hover:bg-blue-700"
          @click="router.push('/flights')"
        >
          Cari Tiket Penerbangan
        </button>

        <button
          type="button"
          class="ml-3 mt-3 rounded-xl border border-slate-300 bg-white px-5 py-3 font-semibold text-slate-700 transition hover:bg-slate-100"
          @click="loadBookings"
        >
          Muat Ulang
        </button>
      </div>

      <!-- BOOKING LIST -->
      <div v-else class="space-y-5">
        <!-- TOTAL & RELOAD -->
        <div class="flex items-center justify-between gap-3">
          <p class="text-sm text-slate-600">
            Total pemesanan:
            <span class="font-bold text-slate-900">
              {{ sortedBookings.length }}
            </span>
          </p>

          <button
            type="button"
            class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
            @click="loadBookings"
          >
            Muat Ulang
          </button>
        </div>

        <!-- BOOKING CARD -->
        <article
          v-for="booking in sortedBookings"
          :key="booking.bookingId"
          class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
        >
          <!-- CARD HEADER -->
          <div
            class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6"
          >
            <div>
              <p class="text-xs font-medium uppercase tracking-wide text-slate-500">
                Kode Pemesanan
              </p>

              <p class="mt-1 font-bold text-slate-900">
                {{ booking.id || 'Tidak tersedia' }}
              </p>
            </div>

            <span
              class="rounded-full px-3 py-1 text-xs font-semibold"
              :class="
                booking.status === 'Terkonfirmasi'
                  ? 'bg-emerald-50 text-emerald-700'
                  : booking.status === 'Gagal'
                    ? 'bg-red-50 text-red-700'
                    : 'bg-amber-50 text-amber-700'
              "
            >
              {{ booking.status || 'Simulasi' }}
            </span>
          </div>

          <!-- CARD SUMMARY -->
          <div class="p-5 sm:p-6">
            <div class="mb-5">
              <p class="text-lg font-bold text-slate-900">
                {{ booking.flight?.airline || 'Penerbangan' }}
              </p>

              <p class="mt-1 text-sm text-slate-500">
                {{ booking.flight?.code || '-' }}
              </p>

              <p v-if="booking.returnFlight" class="mt-2 text-xs font-medium text-blue-600">
                Pulang-pergi
              </p>
              <p v-else class="mt-2 text-xs font-medium text-slate-500">Sekali jalan</p>
            </div>

            <!-- SUMMARY GRID -->
            <div class="grid grid-cols-1 gap-5 sm:grid-cols-3">
              <div>
                <p class="text-xs text-slate-500">Kota Asal</p>

                <p class="mt-1 font-semibold text-slate-900">
                  {{ booking.flight?.origin || '-' }}
                </p>
              </div>

              <div>
                <p class="text-xs text-slate-500">Kota Tujuan</p>

                <p class="mt-1 font-semibold text-slate-900">
                  {{ booking.flight?.destination || '-' }}
                </p>
              </div>

              <div>
                <p class="text-xs text-slate-500">Tanggal Berangkat</p>

                <p class="mt-1 font-semibold text-slate-900">
                  {{ formatDate(booking.flight?.departureDate) }}
                </p>
              </div>

              <div v-if="booking.returnFlight">
                <p class="text-xs text-slate-500">Tanggal Pulang</p>

                <p class="mt-1 font-semibold text-slate-900">
                  {{ formatDate(booking.returnFlight.departureDate) }}
                </p>
              </div>

              <div>
                <p class="text-xs text-slate-500">Nama Penumpang</p>

                <p class="mt-1 font-semibold text-slate-900">
                  {{ booking.contact?.fullName || '-' }}
                </p>
              </div>

              <div>
                <p class="text-xs text-slate-500">Jumlah Penumpang</p>

                <p class="mt-1 font-semibold text-slate-900">
                  {{ booking.passengerNames?.length || 1 }}
                  orang
                </p>
              </div>

              <div>
                <p class="text-xs text-slate-500">Total Harga</p>

                <p class="mt-1 font-bold text-blue-700">
                  {{ formatPrice(booking.totalPrice) }}
                </p>
              </div>
            </div>

            <!-- BUTTON -->
            <div
              class="mt-6 flex flex-col justify-between gap-4 border-t border-slate-100 pt-5 sm:flex-row sm:items-center"
            >
              <p class="text-xs leading-5 text-slate-500">
                Dibuat:
                {{ formatDateTime(booking.createdAt) }}
              </p>

              <div class="flex flex-wrap items-center gap-2">
                <template v-if="booking.status === 'Pending' || booking.status === 'Gagal'">
                  <button
                    type="button"
                    :disabled="resumingBookingId === booking.bookingId"
                    class="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-amber-600 disabled:opacity-60"
                    @click="resumeBookingPayment(booking)"
                  >
                    {{
                      resumingBookingId === booking.bookingId
                        ? 'Membuka...'
                        : '💳 Lanjutkan Pembayaran'
                    }}
                  </button>

                  <button
                    type="button"
                    :disabled="isSyncingPayment"
                    class="rounded-xl border border-emerald-600 bg-white px-4 py-2.5 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-60"
                    @click="checkActivePaymentStatus(booking.id)"
                  >
                    ✓ Cek Status
                  </button>
                </template>

                <button
                  type="button"
                  class="rounded-xl border border-[#347bd0] bg-white px-4 py-2.5 text-sm font-semibold text-[#347bd0] transition hover:bg-blue-50"
                  @click="goToItineraryFromBooking(booking)"
                >
                  ✨ Rencana Perjalanan
                </button>

                <button
                  type="button"
                  class="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                  @click="goToPackingListFromBooking(booking)"
                >
                  🎒 Daftar Perlengkapan
                </button>

                <button
                  type="button"
                  class="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700"
                  @click="openBooking(booking.bookingId)"
                >
                  {{
                    expandedBooking === booking.bookingId
                      ? 'Tutup Detail'
                      : 'Lihat Detail Pemesanan'
                  }}
                </button>
              </div>
            </div>

            <!-- EXPANDED DETAIL -->
            <div
              v-if="expandedBooking === booking.bookingId"
              class="mt-6 rounded-xl border border-blue-100 bg-blue-50/50 p-5"
            >
              <h2 class="mb-5 text-lg font-bold text-slate-900">Detail Pemesanan</h2>

              <!-- BOOKING INFO -->
              <div class="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <p class="text-xs text-slate-500">Kode Pemesanan</p>

                  <p class="mt-1 font-semibold text-slate-900">
                    {{ booking.id || '-' }}
                  </p>
                </div>

                <div>
                  <p class="text-xs text-slate-500">Status Pemesanan</p>

                  <p class="mt-1 font-semibold text-amber-700">
                    {{ booking.status || 'Simulasi' }}
                  </p>
                </div>

                <div>
                  <p class="text-xs text-slate-500">Tanggal Pemesanan</p>

                  <p class="mt-1 font-semibold text-slate-900">
                    {{ formatDateTime(booking.createdAt) }}
                  </p>
                </div>
              </div>

              <!-- OUTBOUND FLIGHT -->
              <div class="rounded-xl border border-slate-200 bg-white p-4">
                <h3 class="mb-4 font-bold text-slate-900">✈️ Informasi Penerbangan Pergi</h3>

                <div class="mb-4">
                  <p class="text-sm font-bold text-slate-900">
                    {{ booking.flight?.airline || '-' }}
                  </p>

                  <p class="text-sm text-slate-500">
                    Nomor penerbangan:
                    {{ booking.flight?.code || '-' }}
                  </p>
                </div>

                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <p class="text-xs text-slate-500">Bandara Keberangkatan</p>

                    <p class="mt-1 font-semibold text-slate-900">
                      {{ booking.flight?.origin || '-' }}
                    </p>

                    <p class="mt-2 text-xs text-slate-500">Waktu Keberangkatan</p>

                    <p class="mt-1 font-medium text-slate-900">
                      {{
                        formatFlightDateTime(booking.flight?.departureDate, booking.flight?.origin)
                      }}
                    </p>
                  </div>

                  <div>
                    <p class="text-xs text-slate-500">Bandara Kedatangan</p>

                    <p class="mt-1 font-semibold text-slate-900">
                      {{ booking.flight?.destination || '-' }}
                    </p>

                    <p class="mt-2 text-xs text-slate-500">Waktu Kedatangan</p>

                    <p class="mt-1 font-medium text-slate-900">
                      {{
                        formatFlightDateTime(
                          booking.flight?.arrivalDate,
                          booking.flight?.destination,
                        )
                      }}
                    </p>
                  </div>
                </div>

                <div class="mt-4">
                  <p class="text-xs text-slate-500">Durasi Penerbangan</p>

                  <p class="mt-1 font-medium text-slate-900">
                    {{ formatFlightDuration(booking.flight?.duration) }}
                  </p>
                </div>
              </div>

              <!-- RETURN FLIGHT -->
              <div
                v-if="booking.returnFlight"
                class="mt-4 rounded-xl border border-slate-200 bg-white p-4"
              >
                <h3 class="mb-4 font-bold text-slate-900">✈️ Informasi Penerbangan Pulang</h3>

                <div class="mb-4">
                  <p class="text-sm font-bold text-slate-900">
                    {{ booking.returnFlight.airline || '-' }}
                  </p>

                  <p class="text-sm text-slate-500">
                    Nomor penerbangan:
                    {{ booking.returnFlight.code || '-' }}
                  </p>
                </div>

                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <p class="text-xs text-slate-500">Bandara Keberangkatan</p>

                    <p class="mt-1 font-semibold text-slate-900">
                      {{ booking.returnFlight.origin || '-' }}
                    </p>

                    <p class="mt-2 text-xs text-slate-500">Waktu Keberangkatan</p>

                    <p class="mt-1 font-medium text-slate-900">
                      {{
                        formatFlightDateTime(
                          booking.returnFlight.departureDate,
                          booking.returnFlight.origin,
                        )
                      }}
                    </p>
                  </div>

                  <div>
                    <p class="text-xs text-slate-500">Bandara Kedatangan</p>

                    <p class="mt-1 font-semibold text-slate-900">
                      {{ booking.returnFlight.destination || '-' }}
                    </p>

                    <p class="mt-2 text-xs text-slate-500">Waktu Kedatangan</p>

                    <p class="mt-1 font-medium text-slate-900">
                      {{
                        formatFlightDateTime(
                          booking.returnFlight.arrivalDate,
                          booking.returnFlight.destination,
                        )
                      }}
                    </p>
                  </div>
                </div>

                <div class="mt-4">
                  <p class="text-xs text-slate-500">Durasi Penerbangan</p>

                  <p class="mt-1 font-medium text-slate-900">
                    {{ formatFlightDuration(booking.returnFlight.duration) }}
                  </p>
                </div>
              </div>

              <!-- PASSENGERS -->
              <div class="mt-4 rounded-xl border border-slate-200 bg-white p-4">
                <h3 class="mb-3 font-bold text-slate-900">👤 Informasi Penumpang</h3>

                <p class="mb-3 text-sm text-slate-500">
                  Jumlah penumpang:
                  <span class="font-semibold text-slate-900">
                    {{ booking.passengerNames?.length || 1 }} orang
                  </span>
                </p>

                <div
                  v-for="(name, index) in booking.passengerNames"
                  :key="index"
                  class="mb-2 flex items-center gap-3 rounded-lg bg-slate-50 p-3 last:mb-0"
                >
                  <div
                    class="flex h-9 w-9 items-center justify-center rounded-full bg-blue-100 font-bold text-blue-700"
                  >
                    {{ index + 1 }}
                  </div>

                  <div>
                    <p class="text-xs text-slate-500">Penumpang {{ index + 1 }}</p>

                    <p class="font-semibold text-slate-900">
                      {{ name }}
                    </p>
                  </div>
                </div>
              </div>

              <!-- PRICE -->
              <div
                class="mt-4 flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4"
              >
                <div>
                  <p class="text-sm text-slate-500">Total Harga Pemesanan</p>

                  <p class="mt-1 text-xs text-slate-400">Harga tercatat pada pemesanan</p>
                </div>

                <p class="text-lg font-bold text-blue-700">
                  {{ formatPrice(booking.totalPrice) }}
                </p>
              </div>

              <p class="mt-4 text-xs leading-5 text-slate-500">
                Data detail ini ditampilkan berdasarkan informasi pemesanan yang tersimpan dan
                diterima dari server TripMate.
              </p>
            </div>
          </div>
        </article>
      </div>
    </div>

    <!-- MODAL LANJUTKAN PEMBAYARAN MIDTRANS SANDBOX BERTEMA TRIPMATE -->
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
              TripMate · Lanjutkan Pembayaran Sandbox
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

        <div
          class="grid flex-1 grid-cols-1 gap-6 overflow-y-auto p-5 sm:p-6 lg:grid-cols-[0.9fr_1.1fr]"
        >
          <div
            class="flex flex-col justify-between gap-5 rounded-2xl border border-blue-100 bg-white p-5"
          >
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
                  {{ formatPrice(activePaymentInfo?.amount) }}
                </p>
              </div>

              <div
                class="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs leading-5 text-amber-900"
              >
                <p class="font-bold">Panduan Pembayaran Sandbox:</p>
                <p class="mt-1">
                  Pilih QRIS atau Virtual Account di samping, selesaikan pembayaran di Simulator
                  Sandbox Midtrans, lalu klik <strong>Cek Status Pembayaran</strong>.
                </p>
              </div>
            </div>

            <div class="space-y-2.5">
              <button
                type="button"
                :disabled="isSyncingPayment"
                class="w-full rounded-xl bg-[#347bd0] px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
                @click="checkActivePaymentStatus()"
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
            <div id="history-snap-container" class="h-full min-h-[540px] w-full"></div>
          </div>
        </div>
      </div>
    </div>
  </main>
</template>
