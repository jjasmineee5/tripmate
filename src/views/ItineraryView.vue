<!--
  ============================================================================
  FILE: src/views/ItineraryView.vue (Halaman Rencana Perjalanan — Route: /itinerary)
  FUNGSI: Membuat jadwal harian otomatis dengan AI (Google Gemini), edit manual
          aktivitas/biaya, simpan ke database, serta panel 5 fitur AI khusus Premium.
  ============================================================================
-->
<script setup>
import { computed, ref, watch, onMounted } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'

const router = useRouter()
const route = useRoute()
const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')

const currentUser = ref(JSON.parse(localStorage.getItem('tripmate-current-user') || '{}'))
const isPremium = computed(() => {
  return (
    currentUser.value?.status_premium == 1 ||
    currentUser.value?.is_premium === true ||
    currentUser.value?.isPremium === true
  )
})

function goToPremium() {
  router.push('/premium')
}

// Mengambil data perjalanan dan detail itinerary dari database
async function loadTripFromDatabase() {
  const tripId = route.query.tripId
  if (!tripId) return

  const token = localStorage.getItem('tripmate-token')
  if (!token) {
    errorMessage.value = 'Sesi login tidak ditemukan. Silakan login kembali.'
    router.push('/login')
    return
  }

  try {
    // Mengambil data perjalanan
    const response = await fetch(`${API_ORIGIN}/api/perjalanan`, {
      headers: { Authorization: `Bearer ${token}` },
    })

    const result = await response.json()

    if (!response.ok || result.success === false) {
      throw new Error(result.message || 'Gagal mengambil data perjalanan.')
    }

    const trips = result.data || []
    const trip = trips.find((item) => String(item.id_perjalanan) === String(tripId))

    if (!trip) {
      throw new Error('Perjalanan yang dipilih tidak ditemukan.')
    }

    // Mengisi detail perjalanan
    destination.value = trip.tujuan_perjalanan || ''
    startDate.value = trip.tanggal_mulai ? String(trip.tanggal_mulai).slice(0, 10) : ''
    endDate.value = trip.tanggal_selesai ? String(trip.tanggal_selesai).slice(0, 10) : ''

    // Mengambil detail itinerary & riwayat pemesanan terkait trip ini secara paralel
    const [itineraryResponse, historyResponse] = await Promise.all([
      fetch(`${API_ORIGIN}/api/itinerary-db/${tripId}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch(`${API_ORIGIN}/api/history`, {
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => null),
    ])

    const itineraryResult = await itineraryResponse.json()

    if (!itineraryResponse.ok || itineraryResult.success === false) {
      throw new Error(itineraryResult.message || 'Gagal memuat detail itinerary.')
    }

    // Sinkronkan tiket penerbangan yang terhubung ke trip ini (jika ada)
    if (historyResponse && historyResponse.ok) {
      const historyResult = await historyResponse.json().catch(() => ({}))
      const bookingsList = Array.isArray(historyResult.data) ? historyResult.data : []
      const linkedBooking = bookingsList.find((b) => Number(b.id_perjalanan) === Number(tripId))
      if (linkedBooking) {
        const syncedFlight = {
          airline: linkedBooking.maskapai || 'Maskapai',
          code: linkedBooking.kode_penerbangan || '-',
          origin: linkedBooking.bandara_keberangkatan || '',
          destination: linkedBooking.bandara_kedatangan || '',
          departureDate: String(linkedBooking.waktu_keberangkatan || '').slice(0, 10),
          departure: String(linkedBooking.waktu_keberangkatan || '').slice(11, 16),
          arrival: String(linkedBooking.waktu_kedatangan || '').slice(11, 16),
          returnFlight: linkedBooking.id_penerbangan_pulang
            ? {
                airline: linkedBooking.maskapai_pulang || linkedBooking.maskapai || 'Maskapai',
                code: linkedBooking.kode_penerbangan_pulang || '-',
                origin: linkedBooking.bandara_keberangkatan_pulang || '',
                destination: linkedBooking.bandara_kedatangan_pulang || '',
                departureDate: String(linkedBooking.waktu_keberangkatan_pulang || '').slice(0, 10),
                departure: String(linkedBooking.waktu_keberangkatan_pulang || '').slice(11, 16),
                arrival: String(linkedBooking.waktu_kedatangan_pulang || '').slice(11, 16),
              }
            : null,
          sourceBookingId: linkedBooking.kode_pemesanan || '',
          selectedAt: new Date().toISOString(),
        }
        selectedFlight.value = syncedFlight
        try {
          localStorage.setItem(flightStorageKey, JSON.stringify(syncedFlight))
        } catch {
          // Abaikan error localStorage
        }
      } else if (route.query.fromBooking === 'true') {
        loadFlight()
      }
    } else if (route.query.fromBooking === 'true') {
      loadFlight()
    }

    // Memasukkan itinerary ke tampilan
    if (itineraryResult.data && itineraryResult.data.days) {
      itineraryDays.value = normalizeDays(itineraryResult.data.days)
    } else {
      itineraryDays.value = []
    }

    selectedDay.value = 0
    errorMessage.value = ''
    successMessage.value = ''
  } catch (error) {
    errorMessage.value = error.message || 'Gagal memuat data perjalanan.'
  }
}

const flightStorageKey = 'tripmate-selected-flight'

// Storage itinerary dipisahkan berdasarkan akun yang sedang login.
function getItineraryStorageKey() {
  const user = readJson('tripmate-current-user', {})
  const userId = user?.id ?? user?.id_pengguna
  return userId != null ? `tripmate-itinerary-user-${userId}` : null
}

function getActiveBookingId() {
  if (route.query.bookingId) return String(route.query.bookingId).trim()
  if (route.query.fromBooking === 'true' && selectedFlight.value?.sourceBookingId) {
    return String(selectedFlight.value.sourceBookingId).trim()
  }
  return ''
}

function getBookingItineraryStorageKey(bookingId = getActiveBookingId()) {
  const baseKey = getItineraryStorageKey()
  if (!baseKey || !bookingId) return null
  return `${baseKey}-booking-${bookingId}`
}

const destination = ref('')
const startDate = ref('')
const endDate = ref('')
const basicPreferenceOptions = [
  'Wisata alam',
  'Kuliner lokal',
  'Tempat populer',
  'Budaya & sejarah',
  'Pantai & santai',
  'Belanja & oleh-oleh',
]
const selectedBasicPreferences = ref(['Wisata alam', 'Kuliner lokal', 'Tempat populer'])
const preferences = ref(selectedBasicPreferences.value.join(', '))
const budget = ref('medium')

function toggleBasicPreference(option) {
  const exists = selectedBasicPreferences.value.includes(option)
  if (exists) {
    selectedBasicPreferences.value = selectedBasicPreferences.value.filter((item) => item !== option)
  } else {
    selectedBasicPreferences.value = [...selectedBasicPreferences.value, option]
  }
  preferences.value = selectedBasicPreferences.value.join(', ')
}

function syncBasicPreferencesFromString(rawText) {
  const text = String(rawText || '').toLowerCase()
  const matched = basicPreferenceOptions.filter((opt) => text.includes(opt.toLowerCase()))
  if (matched.length > 0) {
    selectedBasicPreferences.value = matched
    preferences.value = matched.join(', ')
  }
}

const today = (() => {
  const date = new Date()
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().split('T')[0]
})()

const selectedFlight = ref(null)
const itineraryDays = ref([])
const selectedDay = ref(0)

const dbTripId = ref(null)

const isGenerating = ref(false)
const isSaving = ref(false)
const errorMessage = ref('')
const successMessage = ref('')
const isEditing = ref(false)

const budgetAdjustmentAmount = ref('')
const isAdjustingBudget = ref(false)
const specificPreferences = ref('')
const isPersonalizing = ref(false)
const isLoadingRecommendations = ref(false)
const recommendedActivities = ref([])
const recommendedPlaces = ref([])
const isGeneratingAlternative = ref(false)
const alternativeTheme = ref('')

const newActivityName = ref('')
const newActivityTime = ref('')
const newActivityDescription = ref('')

function readJson(key, fallback = null) {
  try {
    const value = localStorage.getItem(key)
    return value ? JSON.parse(value) : fallback
  } catch {
    return fallback
  }
}

async function saveItinerary() {
  if (!destination.value.trim()) {
    errorMessage.value = 'Destinasi perjalanan belum diisi.'
    successMessage.value = ''
    return false
  }

  if (!Array.isArray(itineraryDays.value) || itineraryDays.value.length === 0) {
    errorMessage.value = 'Buat rencana perjalanan terlebih dahulu sebelum menyimpan.'
    successMessage.value = ''
    return false
  }

  try {
    const savedData = {
      destination: destination.value.trim(),
      startDate: startDate.value,
      endDate: endDate.value,
      preferences: preferences.value,
      budget: budget.value,
      days: JSON.parse(JSON.stringify(itineraryDays.value)),
      updatedAt: new Date().toISOString(),
    }

    // Simpan ke localStorage khusus akun yang sedang login
    const itineraryStorageKey = getItineraryStorageKey()
    if (!itineraryStorageKey) {
      throw new Error('ID akun tidak ditemukan. Silakan login kembali.')
    }
    localStorage.setItem(itineraryStorageKey, JSON.stringify(savedData))

    // Simpan juga per kode pemesanan agar saat dibuka kembali dari Riwayat Pemesanan tidak kosong
    const bookingStorageKey = getBookingItineraryStorageKey()
    if (bookingStorageKey) {
      localStorage.setItem(bookingStorageKey, JSON.stringify(savedData))
    }

    // Verifikasi localStorage
    const verification = localStorage.getItem(itineraryStorageKey)

    if (!verification) {
      throw new Error('Data rencana perjalanan tidak ditemukan setelah disimpan.')
    }

    const verifiedData = JSON.parse(verification)

    if (
      verifiedData.destination !== savedData.destination ||
      !Array.isArray(verifiedData.days) ||
      verifiedData.days.length !== savedData.days.length
    ) {
      throw new Error('Verifikasi penyimpanan rencana perjalanan gagal.')
    }

    // Simpan detail itinerary ke database jika trip berasal dari database
    const tripId = route.query.tripId
    const token = localStorage.getItem('tripmate-token')

    if (tripId && token) {
      const response = await fetch(`${API_ORIGIN}/api/itinerary-db/save`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          dbTripId: Number(tripId),
          destination: destination.value.trim(),
          startDate: startDate.value,
          endDate: endDate.value,
          days: itineraryDays.value,
        }),
      })

      const result = await response.json()

      if (!response.ok || result.success === false) {
        throw new Error(result.message || 'Gagal menyimpan itinerary ke database.')
      }
    }

    successMessage.value = 'Rencana perjalanan berhasil disimpan!'
    errorMessage.value = ''

    return true
  } catch (error) {
    successMessage.value = ''
    errorMessage.value = error.message || 'Rencana perjalanan gagal disimpan.'

    return false
  }
}

function loadFlight() {
  const flight = readJson(flightStorageKey)
  selectedFlight.value = flight && flight.selectedAt ? flight : null
}

function loadSavedItinerary(tripId = null) {
  let saved

  // Jika membuka perjalanan tertentu, cari storage khusus ID tersebut.
  if (tripId) {
    saved = readJson(`tripmate-itinerary-${tripId}`)

    // Jangan fallback ke storage global lama karena bisa milik akun lain.
  } else {
    // Hanya membaca itinerary dari storage akun saat ini, bukan storage global lama.
    const itineraryStorageKey = getItineraryStorageKey()
    saved = itineraryStorageKey ? readJson(itineraryStorageKey) : null
  }

  if (!saved) return false

  destination.value = saved.destination || ''
  startDate.value = saved.startDate || ''
  endDate.value = saved.endDate || ''
  preferences.value = saved.preferences || 'Wisata, kuliner, dan tempat populer'
  budget.value = saved.budget || 'medium'
  dbTripId.value = saved.dbTripId || tripId || null
  itineraryDays.value = normalizeDays(saved.days)
  selectedDay.value = 0

  return true
}

function applyBookingContext() {
  if (route.query.fromBooking !== 'true') return

  loadFlight()

  if (selectedFlight.value) {
    const flight = selectedFlight.value
    const outbound = flight.outboundFlight || flight
    const returning = flight.returnFlight || null

    // Otomatis mengisi destinasi dari tiket yang dipilih
    if (outbound.destination) {
      destination.value = outbound.destination
    }

    // Otomatis mengisi tanggal berangkat
    if (outbound.departureDate) {
      startDate.value = outbound.departureDate
    }

    // Mengisi tanggal pulang jika tiket return tersedia
    if (returning?.departureDate) {
      endDate.value = returning.departureDate
    } else {
      endDate.value = ''
    }
  }

  // Tetap mendukung tanggal dari query route jika tersedia
  if (route.query.startDate) {
    startDate.value = String(route.query.startDate)
  }

  if (route.query.endDate) {
    endDate.value = String(route.query.endDate)
  }

  // Jika pemesanan ini sudah pernah punya itinerary tersimpan, muat kembali alih-alih dikosongkan
  const bookingStorageKey = getBookingItineraryStorageKey()
  const savedForBooking = bookingStorageKey ? readJson(bookingStorageKey) : null
  if (savedForBooking && Array.isArray(savedForBooking.days) && savedForBooking.days.length > 0) {
    destination.value = savedForBooking.destination || destination.value
    startDate.value = savedForBooking.startDate || startDate.value
    endDate.value = savedForBooking.endDate || endDate.value
    preferences.value = savedForBooking.preferences || preferences.value
    budget.value = savedForBooking.budget || budget.value
    itineraryDays.value = normalizeDays(savedForBooking.days)
    selectedDay.value = 0
    errorMessage.value = ''
    successMessage.value = ''
    return
  }

  itineraryDays.value = []
  selectedDay.value = 0
  errorMessage.value = ''
  successMessage.value = ''
}

// Muat itinerary tersimpan hanya saat pengguna membuka perjalanan dengan ID tertentu.
// Halaman itinerary tanpa tripId dimulai dalam kondisi kosong (untuk rencana baru).
if (route.query.tripId) {
  loadSavedItinerary(route.query.tripId)
}
applyBookingContext()

const flightSummary = computed(() => {
  if (!selectedFlight.value) return null

  const flight = selectedFlight.value
  const outbound = flight.outboundFlight || flight
  const returning = flight.returnFlight || null

  return {
    airline: outbound.airline || flight.airline || 'Maskapai',
    code: outbound.code || flight.code || '-',
    origin: outbound.origin || flight.origin || '',
    destination: outbound.destination || flight.destination || destination.value,
    departureDate: outbound.departureDate || flight.departureDate || startDate.value,
    departureTime: outbound.departure || outbound.departureTime || '',
    arrivalTime: outbound.arrival || outbound.arrivalTime || '',
    returnFlight: returning
      ? {
          airline: returning.airline || 'Maskapai',
          code: returning.code || '-',
          origin: returning.origin || '',
          destination: returning.destination || '',
          departureDate: returning.departureDate || '',
          departureTime: returning.departure || returning.departureTime || '',
          arrivalTime: returning.arrival || returning.arrivalTime || '',
        }
      : null,
  }
})

const activeDay = computed(() => {
  return itineraryDays.value[selectedDay.value] || null
})

const totalActivities = computed(() => {
  return itineraryDays.value.reduce((total, day) => total + (day.activities?.length || 0), 0)
})

const budgetLabel = computed(() => {
  const labels = {
    low: 'Hemat',
    medium: 'Menengah',
    high: 'Fleksibel',
  }

  return labels[budget.value] || 'Menengah'
})

function formatDate(dateString) {
  if (!dateString) return 'Belum ditentukan'

  const date = new Date(`${dateString}T12:00:00`)

  if (Number.isNaN(date.getTime())) return dateString

  return date.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function getDayDate(index) {
  if (itineraryDays.value[index]?.date) {
    return formatDate(itineraryDays.value[index].date)
  }

  if (!startDate.value) return `Hari ${index + 1}`

  const date = new Date(`${startDate.value}T12:00:00`)
  date.setDate(date.getDate() + index)

  return formatDate(
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate(),
    ).padStart(2, '0')}`,
  )
}

function normalizeDays(days) {
  if (!Array.isArray(days)) return []

  return days.map((day, index) => ({
    ...day,
    day: Number(day.day) || index + 1,
    date: day.date || '',
    title: day.title || `Hari ${index + 1}`,
    activities: Array.isArray(day.activities)
      ? day.activities.map((activity) => ({
          time: activity.time || '',
          name: activity.name || activity.title || 'Aktivitas',
          description: activity.description || '',
          location: activity.location || '',
          estimatedCost: activity.estimatedCost ?? '',
          completed: Boolean(activity.completed),
        }))
      : [],
  }))
}

// Tombol "Buat Rencana Perjalanan" (AI Dasar — Free & Premium):
// Memanggil POST /api/itinerary (Google Gemini API) lalu menyimpan hasilnya ke database/localStorage
async function generateItinerary() {
  errorMessage.value = ''
  successMessage.value = ''

  if (!destination.value.trim()) {
    errorMessage.value = 'Masukkan destinasi perjalanan terlebih dahulu.'
    return
  }

  if (!startDate.value || !endDate.value) {
    errorMessage.value = 'Pilih tanggal mulai dan tanggal selesai perjalanan.'
    return
  }

  if (startDate.value < today) {
    errorMessage.value = 'Tanggal mulai perjalanan tidak boleh di masa lalu.'
    return
  }

  if (endDate.value < startDate.value) {
    errorMessage.value = 'Tanggal selesai tidak boleh sebelum tanggal mulai.'
    return
  }

  const start = new Date(`${startDate.value}T12:00:00`)
  const end = new Date(`${endDate.value}T12:00:00`)
  const duration = Math.round((end.getTime() - start.getTime()) / 86400000) + 1

  if (duration > 180) {
    errorMessage.value = 'Durasi perjalanan maksimal 180 hari.'
    return
  }

  // Ambil token JWT dari localStorage
  const token = localStorage.getItem('tripmate-token')

  if (!token) {
    errorMessage.value = 'Sesi login tidak ditemukan. Silakan login kembali.'
    router.push('/login')
    return
  }

  isGenerating.value = true

  try {
    const flight = selectedFlight.value
    const outbound = flight ? flight.outboundFlight || flight : null
    const returning = flight?.returnFlight || null

    const response = await fetch(`${API_ORIGIN}/api/itinerary`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        destination: destination.value.trim(),
        startDate: startDate.value,
        endDate: endDate.value,
        preferences: preferences.value,
        budget: budget.value,
        flight: flight
          ? {
              airline: outbound.airline || '',
              code: outbound.code || '',
              origin: outbound.origin || '',
              destination: outbound.destination || destination.value,
              departureDate: outbound.departureDate || startDate.value,
              departureTime: outbound.departure || outbound.departureTime || '',
              arrivalTime: outbound.arrival || outbound.arrivalTime || '',
              returnDate: returning?.departureDate || '',
              returnDeparture: returning?.departure || returning?.departureTime || '',
              returnArrival: returning?.arrival || returning?.arrivalTime || '',
              hasReturnFlight: Boolean(returning),
            }
          : null,
      }),
    })

    const result = await response.json()

    if (response.status === 401) {
      localStorage.removeItem('tripmate-token')
      localStorage.removeItem('tripmate-current-user')
      router.push('/login')
      throw new Error('Sesi login berakhir. Silakan login kembali.')
    }

    if (!response.ok || !result.success) {
      throw new Error(result.message || 'Gagal membuat rencana perjalanan.')
    }

    const days = normalizeDays(result.itinerary?.days)

    if (!days.length) {
      throw new Error('AI belum menghasilkan agenda. Silakan coba lagi.')
    }

    itineraryDays.value = days
    selectedDay.value = 0
    isEditing.value = false

    const saved = await saveItinerary()

    if (saved) {
      successMessage.value = 'Rencana perjalanan berhasil dibuat dan disimpan!'
    }
  } catch (error) {
    errorMessage.value =
      error.message ||
      'Tidak dapat terhubung ke backend. Pastikan backend TripMate sedang berjalan.'
    successMessage.value = ''
  } finally {
    isGenerating.value = false
  }
}

async function toggleActivity(activity) {
  activity.completed = !activity.completed
  errorMessage.value = ''
  successMessage.value = ''
  await saveItinerary()
}

async function addActivity() {
  if (!activeDay.value) return

  if (!newActivityName.value.trim()) {
    errorMessage.value = 'Nama aktivitas harus diisi.'
    successMessage.value = ''
    return
  }

  const inputTime = newActivityTime.value.trim() || '09:00'
  const normalizedTime = inputTime.replace('.', ':')
  const timeMatch = normalizedTime.match(/^([01]\d|2[0-3]):([0-5]\d)$/)

  if (!timeMatch) {
    errorMessage.value = 'Format jam tidak valid. Gunakan HH:mm, misalnya 09:00 atau 20:30.'
    successMessage.value = ''
    return
  }

  activeDay.value.activities.push({
    time: normalizedTime,
    name: newActivityName.value.trim(),
    description: newActivityDescription.value.trim(),
    location: '',
    estimatedCost: '',
    completed: false,
  })

  activeDay.value.activities.sort((a, b) => {
    const timeA = String(a.time || '23:59').replace('.', ':')
    const timeB = String(b.time || '23:59').replace('.', ':')
    return timeA.localeCompare(timeB)
  })

  newActivityName.value = ''
  newActivityTime.value = ''
  newActivityDescription.value = ''
  errorMessage.value = ''
  successMessage.value = ''

  await saveItinerary()
}

async function removeActivity(index) {
  if (!activeDay.value) return

  activeDay.value.activities.splice(index, 1)
  errorMessage.value = ''
  successMessage.value = ''

  await saveItinerary()
}

async function saveChanges() {
  if (isSaving.value) return

  isSaving.value = true
  errorMessage.value = ''
  successMessage.value = ''

  try {
    const saved = await saveItinerary()

    if (saved) {
      isEditing.value = false
    }
  } finally {
    isSaving.value = false
  }
}

// Tombol "Sesuaikan Budget" (FITUR PREMIUM 1 / UC-020):
// Memanggil POST /api/premium/itinerary/adjust-budget untuk menyesuaikan jadwal sesuai target anggaran
async function adjustItineraryBudget() {
  errorMessage.value = ''
  successMessage.value = ''

  const targetBudget = Number(budgetAdjustmentAmount.value)
  if (!Number.isFinite(targetBudget) || targetBudget <= 0) {
    errorMessage.value = 'Masukkan target budget yang valid dan lebih dari 0.'
    return
  }

  if (!itineraryDays.value.length) {
    errorMessage.value = 'Buat itinerary terlebih dahulu sebelum menyesuaikan budget.'
    return
  }

  const token = localStorage.getItem('tripmate-token')
  if (!token) {
    errorMessage.value = 'Sesi login tidak ditemukan. Silakan login kembali.'
    router.push('/login')
    return
  }

  isAdjustingBudget.value = true
  try {
    const response = await fetch(`${API_ORIGIN}/api/premium/itinerary/adjust-budget`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        destination: destination.value.trim(),
        targetBudget,
        itinerary: { days: itineraryDays.value },
      }),
    })

    const result = await response.json()

    if (response.status === 401) {
      localStorage.removeItem('tripmate-token')
      localStorage.removeItem('tripmate-current-user')
      router.push('/login')
      throw new Error('Sesi login berakhir. Silakan login kembali.')
    }

    if (!response.ok || !result.success) {
      throw new Error(result.message || 'Gagal menyesuaikan itinerary dengan budget.')
    }

    const adjustedDays = normalizeDays(result.itinerary?.days)
    if (!adjustedDays.length) {
      throw new Error('AI tidak mengembalikan itinerary yang valid.')
    }

    itineraryDays.value = adjustedDays
    selectedDay.value = 0
    isEditing.value = false

    const saved = await saveItinerary()
    if (saved) {
      successMessage.value = 'Itinerary berhasil disesuaikan dengan target budget dan disimpan!'
      errorMessage.value = ''
    }
  } catch (error) {
    errorMessage.value = error.message || 'Gagal menyesuaikan budget itinerary.'
    successMessage.value = ''
  } finally {
    isAdjustingBudget.value = false
  }
}

// Helper bersama untuk memanggil endpoint AI khusus Premium (/api/premium/itinerary/*)
// Jika akun bukan Premium (HTTP 403), menampilkan pesan upgrade ke halaman /premium
async function callPremiumEndpoint(path, payload) {
  const token = localStorage.getItem('tripmate-token')
  if (!token) {
    errorMessage.value = 'Sesi login tidak ditemukan. Silakan login kembali.'
    router.push('/login')
    return null
  }

  const response = await fetch(`${API_ORIGIN}/api/premium/itinerary/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  })

  const result = await response.json()

  if (response.status === 401) {
    localStorage.removeItem('tripmate-token')
    localStorage.removeItem('tripmate-current-user')
    router.push('/login')
    throw new Error('Sesi login berakhir. Silakan login kembali.')
  }

  if (!response.ok || !result.success) {
    throw new Error(result.message || 'Permintaan fitur Premium gagal.')
  }

  return result
}

// Tombol "Personalisasi" (FITUR PREMIUM 2 / UC-017) -> POST /api/premium/itinerary/personalize
async function personalizeItinerary() {
  errorMessage.value = ''
  successMessage.value = ''

  if (!specificPreferences.value.trim()) {
    errorMessage.value = 'Masukkan preferensi spesifik terlebih dahulu.'
    return
  }

  if (!itineraryDays.value.length) {
    errorMessage.value = 'Buat itinerary terlebih dahulu sebelum mempersonalisasi.'
    return
  }

  isPersonalizing.value = true
  try {
    const result = await callPremiumEndpoint('personalize', {
      destination: destination.value.trim(),
      specificPreferences: specificPreferences.value.trim(),
      itinerary: { days: itineraryDays.value },
    })
    if (!result) return

    const days = normalizeDays(result.itinerary?.days)
    if (!days.length) throw new Error('AI tidak mengembalikan itinerary yang valid.')

    itineraryDays.value = days
    selectedDay.value = 0
    const saved = await saveItinerary()
    if (saved) successMessage.value = 'Itinerary berhasil dipersonalisasi dan disimpan!'
  } catch (error) {
    errorMessage.value = error.message || 'Gagal mempersonalisasi itinerary.'
  } finally {
    isPersonalizing.value = false
  }
}

// Tombol "Rekomendasi Aktivitas" (FITUR PREMIUM 3 / UC-018) -> POST /api/premium/itinerary/recommend-activities
async function fetchRecommendedActivities() {
  errorMessage.value = ''
  successMessage.value = ''
  isLoadingRecommendations.value = true
  try {
    const result = await callPremiumEndpoint('recommend-activities', {
      destination: destination.value.trim(),
      preferences: preferences.value,
      itinerary: { days: itineraryDays.value },
    })
    if (!result) return
    recommendedActivities.value = result.recommendations || []
    successMessage.value = 'Rekomendasi aktivitas berhasil dimuat.'
  } catch (error) {
    errorMessage.value = error.message || 'Gagal mendapatkan rekomendasi aktivitas.'
  } finally {
    isLoadingRecommendations.value = false
  }
}

// Tombol "Rekomendasi Tempat Makan/Kegiatan" (FITUR PREMIUM 4 / UC-019) -> POST /api/premium/itinerary/recommend-places
async function fetchRecommendedPlaces() {
  errorMessage.value = ''
  successMessage.value = ''
  isLoadingRecommendations.value = true
  try {
    const result = await callPremiumEndpoint('recommend-places', {
      destination: destination.value.trim(),
      preferences: preferences.value,
      itinerary: { days: itineraryDays.value },
    })
    if (!result) return
    recommendedPlaces.value = result.places || []
    successMessage.value = 'Rekomendasi tempat makan dan kegiatan berhasil dimuat.'
  } catch (error) {
    errorMessage.value = error.message || 'Gagal mendapatkan rekomendasi tempat.'
  } finally {
    isLoadingRecommendations.value = false
  }
}

// Tombol "Alternatif Itinerary" (FITUR PREMIUM 5 / UC-021) -> POST /api/premium/itinerary/alternatives
async function generateAlternativeItinerary() {
  errorMessage.value = ''
  successMessage.value = ''
  isGeneratingAlternative.value = true
  try {
    const result = await callPremiumEndpoint('alternatives', {
      destination: destination.value.trim(),
      preferences: preferences.value,
      itinerary: { days: itineraryDays.value },
    })
    if (!result) return

    const days = normalizeDays(result.itinerary?.days)
    if (!days.length) throw new Error('AI tidak mengembalikan alternatif itinerary yang valid.')

    itineraryDays.value = days
    alternativeTheme.value = result.theme || ''
    selectedDay.value = 0
    const saved = await saveItinerary()
    if (saved) {
      successMessage.value = `Alternatif itinerary (${alternativeTheme.value || 'Baru'}) berhasil diterapkan dan disimpan!`
    }
  } catch (error) {
    errorMessage.value = error.message || 'Gagal membuat alternatif itinerary.'
  } finally {
    isGeneratingAlternative.value = false
  }
}

function startNewItinerary() {
  destination.value = ''
  startDate.value = ''
  endDate.value = ''
  preferences.value = 'Wisata, kuliner, dan tempat populer'
  budget.value = 'medium'
  selectedFlight.value = null
  dbTripId.value = null
  itineraryDays.value = []
  selectedDay.value = 0
  errorMessage.value = ''
  successMessage.value = ''
  isEditing.value = false

  recommendedActivities.value = []
  recommendedPlaces.value = []
  specificPreferences.value = ''
  alternativeTheme.value = ''

  try {
    const itineraryStorageKey = getItineraryStorageKey()

    if (itineraryStorageKey) {
      localStorage.removeItem(itineraryStorageKey)
    }

    localStorage.removeItem(flightStorageKey)
  } catch {
    errorMessage.value =
      'Rencana perjalanan baru dibuat, tetapi data lama gagal dihapus dari browser.'
  }
}

function goToFlights() {
  router.push('/flights')
}

function escapePdfHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Tombol "Cetak / Simpan PDF": membuka tampilan dokumen cetak rapi seluruh hari itinerary
function exportItineraryPdf() {
  if (!itineraryDays.value.length) {
    errorMessage.value = 'Buat rencana perjalanan terlebih dahulu sebelum menyimpan PDF.'
    return
  }

  const destLabel = destination.value.trim() || 'Perjalanan TripMate'
  const dateRange =
    startDate.value && endDate.value
      ? `${formatDate(startDate.value)} – ${formatDate(endDate.value)}`
      : startDate.value
        ? formatDate(startDate.value)
        : '-'

  const daysHtml = itineraryDays.value
    .map((day, idx) => {
      const dayDate = getDayDate(idx)
      const activitiesHtml = (day.activities || [])
        .map((act) => {
          const cost =
            act.estimatedCost !== '' && act.estimatedCost !== null && act.estimatedCost !== undefined
              ? typeof act.estimatedCost === 'number'
                ? `Rp${act.estimatedCost.toLocaleString('id-ID')}`
                : String(act.estimatedCost)
              : ''
          return `
            <div class="activity ${act.completed ? 'done' : ''}">
              <div class="act-top">
                <span class="act-time">${escapePdfHtml(act.time || 'Fleksibel')}</span>
                <span class="act-name">${act.completed ? '☑ ' : '☐ '}${escapePdfHtml(act.name)}</span>
                ${cost ? `<span class="act-cost">${escapePdfHtml(cost)}</span>` : ''}
              </div>
              ${act.location ? `<div class="act-loc">📍 ${escapePdfHtml(act.location)}</div>` : ''}
              ${act.description ? `<div class="act-desc">${escapePdfHtml(act.description)}</div>` : ''}
            </div>
          `
        })
        .join('')

      return `
        <section class="day-card">
          <div class="day-header">
            <h2>Hari ${idx + 1}: ${escapePdfHtml(day.title || `Rencana Hari ${idx + 1}`)}</h2>
            ${dayDate ? `<span class="day-date">${escapePdfHtml(dayDate)}</span>` : ''}
          </div>
          ${day.description ? `<p class="day-desc">${escapePdfHtml(day.description)}</p>` : ''}
          ${activitiesHtml || '<p class="empty">Belum ada aktivitas pada hari ini.</p>'}
        </section>
      `
    })
    .join('')

  const printWin = window.open('', '_blank', 'width=900,height=700')
  if (!printWin) {
    errorMessage.value = 'Pop-up diblokir browser. Izinkan pop-up untuk menyimpan PDF.'
    return
  }

  printWin.document.write(`<!doctype html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>Rencana Perjalanan - ${escapePdfHtml(destLabel)} | TripMate</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #1e293b; margin: 0; padding: 28px; background: #fff; }
    .header { border-bottom: 2px solid #347bd0; padding-bottom: 14px; margin-bottom: 20px; }
    .brand { font-size: 12px; font-weight: 700; letter-spacing: 1.5px; color: #347bd0; text-transform: uppercase; }
    h1 { margin: 6px 0 4px; font-size: 24px; color: #263951; }
    .meta { font-size: 13px; color: #475569; margin: 0; }
    .day-card { border: 1px solid #cbd5e1; border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; page-break-inside: avoid; }
    .day-header { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 10px; }
    .day-header h2 { margin: 0; font-size: 16px; color: #263951; }
    .day-date { font-size: 12px; color: #347bd0; font-weight: 600; }
    .day-desc { margin: 0 0 10px; font-size: 13px; color: #475569; }
    .activity { padding: 8px 10px; border-left: 3px solid #347bd0; background: #f8fafc; border-radius: 6px; margin-bottom: 8px; }
    .activity.done { border-left-color: #16a34a; background: #f0fdf4; }
    .act-top { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .act-time { font-size: 12px; font-weight: 700; color: #347bd0; min-width: 78px; }
    .act-name { font-size: 14px; font-weight: 700; color: #0f172a; flex: 1; }
    .act-cost { font-size: 12px; font-weight: 600; color: #334155; background: #e2e8f0; padding: 2px 8px; border-radius: 99px; }
    .act-loc { font-size: 12px; color: #475569; margin-top: 4px; }
    .act-desc { font-size: 12.5px; color: #334155; margin-top: 4px; line-height: 1.45; }
    .empty { font-size: 12.5px; color: #64748b; font-style: italic; }
    .footer { margin-top: 20px; font-size: 11px; color: #64748b; text-align: center; }
    @media print { body { padding: 12px; } }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">TripMate · Rencana Perjalanan</div>
    <h1>${escapePdfHtml(destLabel)}</h1>
    <p class="meta">Periode: ${escapePdfHtml(dateRange)} &nbsp;|&nbsp; ${itineraryDays.value.length} Hari &nbsp;|&nbsp; ${totalActivities.value} Aktivitas</p>
  </div>
  ${daysHtml}
  <div class="footer">Dicetak dari TripMate — Plan your trip. Enjoy your journey.</div>
</body>
</html>`)
  printWin.document.close()
  printWin.focus()
  setTimeout(() => printWin.print(), 250)
}

async function goToPackingList() {
  if (!itineraryDays.value.length) {
    errorMessage.value = 'Buat rencana perjalanan terlebih dahulu.'
    return
  }

  const saved = await saveItinerary()

  if (saved) {
    // Pastikan tiket aktif (jika ada) tersimpan agar terbawa ke halaman Daftar Perlengkapan
    if (selectedFlight.value) {
      try {
        localStorage.setItem(flightStorageKey, JSON.stringify(selectedFlight.value))
      } catch {
        // Abaikan error localStorage
      }
    }

    const activeTripId = route.query.tripId || dbTripId.value
    const activeBookingId = getActiveBookingId()
    if (activeTripId) {
      router.push({
        path: '/packing-list',
        query: {
          tripId: String(activeTripId),
          ...(selectedFlight.value ? { fromBooking: 'true' } : {}),
          ...(activeBookingId ? { bookingId: activeBookingId } : {}),
        },
      })
    } else {
      router.push({
        path: '/packing-list',
        query: {
          fromItinerary: 'true',
          ...(selectedFlight.value ? { fromBooking: 'true' } : {}),
          ...(activeBookingId ? { bookingId: activeBookingId } : {}),
          destination: destination.value.trim(),
          ...(startDate.value && endDate.value
            ? {
                duration: String(
                  Math.max(
                    1,
                    Math.min(
                      90,
                      Math.round(
                        (new Date(`${endDate.value}T12:00:00`) -
                          new Date(`${startDate.value}T12:00:00`)) /
                          86400000,
                      ) + 1,
                    ),
                  ),
                ),
              }
            : {}),
        },
      })
    }
  }
}

onMounted(async () => {
  const token = localStorage.getItem('tripmate-token')
  if (token) {
    try {
      const meRes = await fetch(`${API_ORIGIN}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (meRes.ok) {
        const meData = await meRes.json()
        if (meData.success && meData.user) {
          currentUser.value = meData.user
          localStorage.setItem('tripmate-current-user', JSON.stringify(meData.user))
        }
      }
    } catch {
      // Abaikan jika gagal sinkronisasi awal
    }
  }
  await loadTripFromDatabase()

  // Pulihkan draft sessionStorage (agar form & hasil generate tidak hilang saat refresh)
  try {
    const savedDraft = JSON.parse(sessionStorage.getItem(ITINERARY_DRAFT_KEY) || 'null')
    if (savedDraft && savedDraft.routeKey === route.fullPath) {
      if (typeof savedDraft.destination === 'string') destination.value = savedDraft.destination
      if (typeof savedDraft.startDate === 'string') startDate.value = savedDraft.startDate
      if (typeof savedDraft.endDate === 'string') endDate.value = savedDraft.endDate
      if (typeof savedDraft.preferences === 'string') {
        syncBasicPreferencesFromString(savedDraft.preferences)
      }
      if (typeof savedDraft.budget === 'string') budget.value = savedDraft.budget
      if (Array.isArray(savedDraft.itineraryDays) && savedDraft.itineraryDays.length > 0) {
        itineraryDays.value = normalizeDays(savedDraft.itineraryDays)
        selectedDay.value = Math.min(
          Number(savedDraft.selectedDay) || 0,
          itineraryDays.value.length - 1,
        )
      }
    }
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
})

const ITINERARY_DRAFT_KEY = 'tripmate-draft-itinerary'

watch(
  [destination, startDate, endDate, preferences, budget, itineraryDays, selectedDay],
  () => {
    try {
      sessionStorage.setItem(
        ITINERARY_DRAFT_KEY,
        JSON.stringify({
          routeKey: route.fullPath,
          destination: destination.value,
          startDate: startDate.value,
          endDate: endDate.value,
          preferences: preferences.value,
          budget: budget.value,
          itineraryDays: itineraryDays.value,
          selectedDay: selectedDay.value,
        }),
      )
    } catch {
      // Abaikan error penyimpanan
    }
  },
  { deep: true },
)

onBeforeRouteLeave(() => {
  try {
    sessionStorage.removeItem(ITINERARY_DRAFT_KEY)
  } catch {
    // Abaikan error penghapusan
  }
})

watch(
  () => route.query.tripId,
  (newTripId) => {
    if (newTripId) {
      dbTripId.value = String(newTripId)
      itineraryDays.value = []
      recommendedActivities.value = []
      recommendedPlaces.value = []
      loadTripFromDatabase()
    } else if (route.query.fromBooking !== 'true') {
      destination.value = ''
      startDate.value = ''
      endDate.value = ''
      dbTripId.value = null
      itineraryDays.value = []
      selectedDay.value = 0
      recommendedActivities.value = []
      recommendedPlaces.value = []
      errorMessage.value = ''
      successMessage.value = ''
    }
  },
)

watch(
  () => route.query.fromBooking,
  (value) => {
    if (value === 'true') {
      applyBookingContext()
    }
  },
)
</script>

<template>
  <main class="min-h-screen bg-[#dceafa] px-4 py-8 sm:px-6 lg:px-8">
    <div class="mx-auto max-w-6xl">
      <header class="mb-8">
        <p class="text-sm font-bold uppercase tracking-[0.2em] text-[#347bd0]">
          TripMate · Perencana Perjalanan AI
        </p>

        <h1 class="mt-2 text-3xl font-bold text-[#263951] sm:text-4xl">
          Rencanakan Perjalananmu
        </h1>

        <p class="mt-3 max-w-2xl text-[#52657d]">
          Buat rencana perjalanan yang sesuai dengan destinasi, tanggal perjalanan, preferensi, dan
          anggaranmu.
        </p>
      </header>

      <div
        v-if="flightSummary"
        class="mb-6 rounded-2xl border border-blue-200 bg-white p-5 shadow-sm"
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p class="text-sm font-semibold text-[#347bd0]">✈️ Tiket penerbangan terpilih</p>
            <h2 class="mt-1 text-lg font-bold text-[#263951]">
              {{ flightSummary.origin }} → {{ flightSummary.destination }}
            </h2>
            <p class="mt-1 text-sm text-slate-500">
              {{ flightSummary.airline }} ({{ flightSummary.code }})
            </p>
          </div>

          <button
            type="button"
            class="text-sm font-semibold text-[#347bd0] hover:underline"
            @click="goToFlights"
          >
            Ganti tiket
          </button>
        </div>

        <div class="mt-4 grid gap-3 sm:grid-cols-2">
          <div class="rounded-xl bg-[#f5f9ff] p-3">
            <p class="text-xs text-slate-500">Tanggal berangkat</p>
            <p class="mt-1 font-semibold text-[#263951]">
              {{ formatDate(flightSummary.departureDate) }}
            </p>
            <p class="mt-1 text-sm text-slate-500">
              {{ flightSummary.departureTime || 'Jam belum tersedia' }}
              <span v-if="flightSummary.arrivalTime"> – {{ flightSummary.arrivalTime }} </span>
            </p>
          </div>

          <div class="rounded-xl bg-[#f5f9ff] p-3">
            <p class="text-xs text-slate-500">Tanggal pulang</p>

            <template v-if="flightSummary.returnFlight">
              <p class="mt-1 font-semibold text-[#263951]">
                {{ formatDate(flightSummary.returnFlight.departureDate) }}
              </p>
              <p class="mt-1 text-sm text-slate-500">
                {{ flightSummary.returnFlight.origin }} →
                {{ flightSummary.returnFlight.destination }}
              </p>
            </template>

            <p v-else class="mt-1 font-semibold text-slate-500">Tiket pulang belum dipilih</p>
          </div>
        </div>
      </div>

      <div
        v-else
        class="mb-6 flex flex-col justify-between gap-3 rounded-2xl border border-dashed border-blue-300 bg-white/70 p-5 sm:flex-row sm:items-center"
      >
        <div>
          <h2 class="font-bold text-[#263951]">Belum ada tiket aktif yang dipilih</h2>
          <p class="mt-1 text-sm text-[#52657d]">
            Kamu tetap bisa membuat rencana perjalanan tanpa tiket penerbangan.
          </p>
        </div>

        <button
          type="button"
          class="shrink-0 rounded-xl border border-[#347bd0] px-4 py-2 font-semibold text-[#347bd0] hover:bg-blue-50"
          @click="goToFlights"
        >
          Cari Penerbangan
        </button>
      </div>

      <div
        class="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.65fr)]"
      >
        <section class="h-fit rounded-2xl bg-white p-5 shadow-sm sm:p-6">
          <h2 class="text-xl font-bold text-[#263951]">Detail Perjalanan</h2>
          <p class="mt-1 text-sm text-slate-500">
            Lengkapi informasi sebelum membuat rencana perjalanan.
          </p>

          <form class="mt-6 space-y-5" @submit.prevent="generateItinerary">
            <div>
              <label for="destination" class="mb-2 block text-sm font-semibold text-[#263951]">
                Destinasi
              </label>
              <input
                id="destination"
                v-model="destination"
                type="text"
                placeholder="Contoh: Yogyakarta"
                required
                class="w-full rounded-xl border border-slate-300 px-4 py-3 outline-none transition focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
              />
            </div>

            <div class="grid gap-4 sm:grid-cols-2">
              <div>
                <label for="startDate" class="mb-2 block text-sm font-semibold text-[#263951]">
                  Tanggal mulai
                </label>
                <input
                  id="startDate"
                  v-model="startDate"
                  type="date"
                  :min="today"
                  required
                  class="w-full rounded-xl border border-slate-300 px-3 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
                />
              </div>

              <div>
                <label for="endDate" class="mb-2 block text-sm font-semibold text-[#263951]">
                  Tanggal selesai
                </label>
                <input
                  id="endDate"
                  v-model="endDate"
                  type="date"
                  :min="startDate || today"
                  required
                  class="w-full rounded-xl border border-slate-300 px-3 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
                />
              </div>
            </div>

            <div>
              <label class="mb-2 block text-sm font-semibold text-[#263951]">
                Preferensi perjalanan
              </label>
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="option in basicPreferenceOptions"
                  :key="option"
                  type="button"
                  class="rounded-full border px-3.5 py-1.5 text-xs font-semibold transition"
                  :class="
                    selectedBasicPreferences.includes(option)
                      ? 'border-[#347bd0] bg-[#347bd0] text-white shadow-sm'
                      : 'border-slate-300 bg-white text-slate-600 hover:border-[#347bd0] hover:text-[#347bd0]'
                  "
                  @click="toggleBasicPreference(option)"
                >
                  {{ selectedBasicPreferences.includes(option) ? '✓ ' : '' }}{{ option }}
                </button>
              </div>
              <p class="mt-2 text-xs text-slate-500">
                Pilih kategori umum perjalanan. Ingin personalisasi lebih detail dengan teks bebas?
                Gunakan fitur <span class="font-semibold text-[#347bd0]">Personalisasi</span> di AI
                TripMate Premium.
              </p>
            </div>

            <div>
              <label for="budget" class="mb-2 block text-sm font-semibold text-[#263951]">
                Anggaran perjalanan
              </label>
              <select
                id="budget"
                v-model="budget"
                class="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
              >
                <option value="low">Hemat</option>
                <option value="medium">Menengah</option>
                <option value="high">Fleksibel</option>
              </select>
            </div>

            <div
              v-if="errorMessage"
              role="alert"
              class="rounded-xl bg-red-50 p-3 text-sm text-red-700"
            >
              {{ errorMessage }}
            </div>

            <div
              v-if="successMessage"
              role="status"
              class="rounded-xl bg-green-50 p-3 text-sm text-green-700"
            >
              ✓ {{ successMessage }}
            </div>

            <button
              type="submit"
              :disabled="isGenerating"
              class="w-full rounded-xl bg-[#347bd0] px-5 py-3 font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {{
                isGenerating
                  ? 'Sedang Membuat Rencana Perjalanan...'
                  : '✨ Buat Rencana Perjalanan dengan AI'
              }}
            </button>
          </form>
        </section>

        <section class="rounded-2xl bg-white p-5 shadow-sm sm:p-6">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 class="text-xl font-bold text-[#263951]">Rencana Perjalanan</h2>
              <p class="mt-1 text-sm text-slate-500">
                Agenda perjalanan yang dihasilkan AI bisa kamu sesuaikan.
              </p>
            </div>

            <span
              v-if="itineraryDays.length"
              class="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-[#347bd0]"
            >
              {{ itineraryDays.length }} hari
            </span>
          </div>

          <div
            v-if="!itineraryDays.length"
            class="mt-6 flex min-h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center"
          >
            <div class="text-5xl">🗺️</div>
            <h3 class="mt-4 text-lg font-bold text-[#263951]">Rencana perjalanan belum dibuat</h3>
            <p class="mt-2 max-w-sm text-sm leading-6 text-slate-500">
              Isi destinasi, tanggal, dan preferensimu. Tekan tombol “Buat Rencana Perjalanan dengan
              AI” untuk menghasilkan agenda perjalanan.
            </p>
          </div>

          <template v-else>
            <div class="mt-5 flex gap-2 overflow-x-auto pb-2">
              <button
                v-for="(day, index) in itineraryDays"
                :key="`${day.date}-${index}`"
                type="button"
                class="min-w-20 rounded-xl border px-4 py-3 text-left transition"
                :class="
                  selectedDay === index
                    ? 'border-[#347bd0] bg-[#347bd0] text-white'
                    : 'border-slate-200 bg-white text-[#263951] hover:border-blue-300'
                "
                @click="selectedDay = index"
              >
                <span class="block text-xs opacity-80">Hari</span>
                <span class="text-lg font-bold">{{ index + 1 }}</span>
              </button>
            </div>

            <div class="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <h3 class="font-bold text-[#263951]">✨ Fitur AI TripMate Premium</h3>
              <p class="mt-1 text-sm leading-5 text-slate-600">
                Sesuaikan budget, personalisasi preferensi spesifik, cari rekomendasi aktivitas &amp;
                kuliner sekitar, atau buat alternatif itinerary secara otomatis.
              </p>

              <template v-if="isPremium">
                <div class="mt-3 flex flex-col gap-3 sm:flex-row">
                  <input
                    v-model="budgetAdjustmentAmount"
                    type="number"
                    min="1"
                    placeholder="Target budget (Rp)"
                    class="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-[#347bd0]"
                  />
                  <button
                    type="button"
                    :disabled="isAdjustingBudget || isSaving || !itineraryDays.length"
                    class="rounded-lg bg-[#347bd0] px-4 py-2 font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                    @click="adjustItineraryBudget"
                  >
                    {{ isAdjustingBudget ? 'Menyesuaikan...' : 'Sesuaikan Budget ✨' }}
                  </button>
                </div>

                <div class="mt-3 flex flex-col gap-3 sm:flex-row">
                  <input
                    v-model="specificPreferences"
                    type="text"
                    placeholder="Preferensi spesifik (mis. ramah anak, kuliner halal)"
                    class="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#347bd0]"
                  />
                  <button
                    type="button"
                    :disabled="isPersonalizing || isSaving || !itineraryDays.length"
                    class="rounded-lg bg-[#347bd0] px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                    @click="personalizeItinerary"
                  >
                    {{ isPersonalizing ? 'Mempersonalisasi...' : 'Personalisasi' }}
                  </button>
                </div>

                <div class="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    :disabled="isLoadingRecommendations || !itineraryDays.length"
                    class="rounded-lg border border-[#347bd0] bg-white px-3 py-1.5 text-xs font-semibold text-[#347bd0] transition hover:bg-blue-50 disabled:opacity-60"
                    @click="fetchRecommendedActivities"
                  >
                    {{ isLoadingRecommendations ? 'Memuat...' : 'Rekomendasi Aktivitas' }}
                  </button>
                  <button
                    type="button"
                    :disabled="isLoadingRecommendations || !itineraryDays.length"
                    class="rounded-lg border border-[#347bd0] bg-white px-3 py-1.5 text-xs font-semibold text-[#347bd0] transition hover:bg-blue-50 disabled:opacity-60"
                    @click="fetchRecommendedPlaces"
                  >
                    Rekomendasi Tempat Makan/Kegiatan
                  </button>
                  <button
                    type="button"
                    :disabled="isGeneratingAlternative || isSaving || !itineraryDays.length"
                    class="rounded-lg border border-[#347bd0] bg-white px-3 py-1.5 text-xs font-semibold text-[#347bd0] transition hover:bg-blue-50 disabled:opacity-60"
                    @click="generateAlternativeItinerary"
                  >
                    {{ isGeneratingAlternative ? 'Membuat Alternatif...' : 'Alternatif Itinerary' }}
                  </button>
                </div>

                <div
                  v-if="recommendedActivities.length"
                  class="mt-3 rounded-lg border border-amber-200 bg-white p-3 text-xs text-slate-700"
                >
                  <p class="font-bold text-[#263951]">Rekomendasi Aktivitas:</p>
                  <ul class="mt-1 list-disc space-y-1 pl-4">
                    <li v-for="(rec, idx) in recommendedActivities" :key="idx">
                      <strong>{{ rec.name }}</strong> ({{ rec.bestTime || rec.location }}) —
                      {{ rec.description }}
                    </li>
                  </ul>
                </div>

                <div
                  v-if="recommendedPlaces.length"
                  class="mt-3 rounded-lg border border-amber-200 bg-white p-3 text-xs text-slate-700"
                >
                  <p class="font-bold text-[#263951]">Rekomendasi Tempat Makan & Kegiatan:</p>
                  <ul class="mt-1 list-disc space-y-1 pl-4">
                    <li v-for="(place, idx) in recommendedPlaces" :key="idx">
                      <strong>{{ place.name }}</strong> ({{ place.category || 'Rekomendasi' }}) —
                      {{ place.description }}
                    </li>
                  </ul>
                </div>

                <p class="mt-2 text-xs text-slate-500">
                  Fitur ini hanya dapat digunakan oleh akun Premium.
                </p>
              </template>

              <template v-else>
                <button
                  type="button"
                  class="mt-3 w-full rounded-lg bg-[#347bd0] px-4 py-2 font-semibold text-white transition hover:bg-blue-700"
                  @click="goToPremium"
                >
                  Upgrade Premium ✨
                </button>
                <p class="mt-2 text-xs text-slate-500">
                  Upgrade ke Premium untuk membuka personalisasi itinerary, rekomendasi aktivitas,
                  rekomendasi tempat makan/kegiatan, penyesuaian budget, dan alternatif itinerary.
                </p>
              </template>
            </div>

            <div v-if="activeDay" class="mt-5">
              <p class="text-sm font-semibold text-[#347bd0]">
                {{ getDayDate(selectedDay) }}
              </p>
              <h3 class="mt-1 text-xl font-bold text-[#263951]">
                {{ activeDay.title }}
              </h3>

              <p v-if="activeDay.description" class="mt-2 text-sm leading-6 text-slate-600">
                {{ activeDay.description }}
              </p>

              <div
                v-if="!activeDay.activities.length"
                class="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-500"
              >
                Belum ada aktivitas untuk hari ini. Kamu bisa menambahkan aktivitas sendiri.
              </div>

              <div v-else class="mt-5 space-y-3">
                <article
                  v-for="(activity, index) in activeDay.activities"
                  :key="`${activity.time}-${activity.name}-${index}`"
                  class="rounded-xl border border-slate-200 p-4 transition"
                  :class="activity.completed ? 'bg-green-50/70' : 'bg-white'"
                >
                  <div class="flex items-start gap-3">
                    <input
                      :id="`activity-${selectedDay}-${index}`"
                      :checked="activity.completed"
                      type="checkbox"
                      class="mt-1 h-4 w-4 accent-[#347bd0]"
                      @change="toggleActivity(activity)"
                    />

                    <div class="min-w-0 flex-1">
                      <p class="text-xs font-bold text-[#347bd0]">
                        {{ activity.time || 'Waktu fleksibel' }}
                      </p>

                      <label
                        :for="`activity-${selectedDay}-${index}`"
                        class="mt-1 block cursor-pointer font-bold text-[#263951]"
                        :class="activity.completed ? 'line-through opacity-60' : ''"
                      >
                        {{ activity.name }}
                      </label>

                      <p v-if="activity.location" class="mt-1 text-sm text-slate-500">
                        📍 {{ activity.location }}
                      </p>

                      <p v-if="activity.description" class="mt-2 text-sm leading-6 text-slate-600">
                        {{ activity.description }}
                      </p>

                      <p
                        v-if="
                          activity.estimatedCost !== '' &&
                          activity.estimatedCost !== null &&
                          activity.estimatedCost !== undefined
                        "
                        class="mt-2 text-xs font-semibold text-slate-500"
                      >
                        Estimasi biaya:
                        {{
                          typeof activity.estimatedCost === 'number'
                            ? activity.estimatedCost.toLocaleString('id-ID', {
                                style: 'currency',
                                currency: 'IDR',
                                maximumFractionDigits: 0,
                              })
                            : activity.estimatedCost
                        }}
                      </p>
                    </div>

                    <button
                      v-if="isEditing"
                      type="button"
                      :aria-label="`Hapus ${activity.name}`"
                      class="rounded-lg px-2 py-1 text-sm font-semibold text-red-600 hover:bg-red-50"
                      @click="removeActivity(index)"
                    >
                      Hapus
                    </button>
                  </div>
                </article>
              </div>

              <div class="mt-5 rounded-xl bg-[#f5f9ff] p-4">
                <h4 class="font-bold text-[#263951]">Tambah aktivitas</h4>

                <div class="mt-3 grid gap-3 sm:grid-cols-[0.6fr_1.4fr]">
                  <input
                    v-model="newActivityTime"
                    type="text"
                    placeholder="Jam, mis. 09.00"
                    class="min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#347bd0]"
                  />

                  <input
                    v-model="newActivityName"
                    type="text"
                    placeholder="Nama aktivitas"
                    class="min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#347bd0]"
                  />
                </div>

                <textarea
                  v-model="newActivityDescription"
                  rows="2"
                  placeholder="Deskripsi aktivitas (opsional)"
                  class="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#347bd0]"
                />

                <button
                  type="button"
                  class="mt-3 rounded-lg border border-[#347bd0] px-4 py-2 text-sm font-semibold text-[#347bd0] hover:bg-blue-50"
                  @click="addActivity"
                >
                  + Tambah Aktivitas
                </button>
              </div>
            </div>

            <div class="mt-6 rounded-xl bg-slate-50 p-4">
              <div class="grid grid-cols-2 gap-4">
                <div>
                  <p class="text-xs text-slate-500">Total aktivitas</p>
                  <p class="mt-1 text-xl font-bold text-[#263951]">
                    {{ totalActivities }}
                  </p>
                </div>

                <div>
                  <p class="text-xs text-slate-500">Anggaran pilihan</p>
                  <p class="mt-1 text-xl font-bold text-[#263951]">
                    {{ budgetLabel }}
                  </p>
                </div>
              </div>
            </div>

            <div class="mt-5 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                class="flex-1 rounded-xl border border-[#347bd0] px-4 py-3 font-semibold text-[#347bd0] hover:bg-blue-50"
                @click="isEditing = !isEditing"
              >
                {{ isEditing ? 'Selesai Mengedit' : 'Ubah Aktivitas' }}
              </button>

              <button
                type="button"
                :disabled="isSaving || isGenerating"
                class="flex-1 rounded-xl bg-[#347bd0] px-4 py-3 font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                @click="saveChanges"
              >
                {{ isSaving ? 'Menyimpan...' : 'Simpan Rencana Perjalanan' }}
              </button>
            </div>

            <div
              v-if="successMessage"
              role="status"
              class="mt-3 rounded-xl border border-green-200 bg-green-50 p-3 text-sm font-medium text-green-700"
            >
              ✓ {{ successMessage }}
            </div>

            <div
              v-if="errorMessage"
              role="alert"
              class="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-700"
            >
              {{ errorMessage }}
            </div>

            <button
              type="button"
              class="mt-3 w-full rounded-xl bg-[#347bd0] px-4 py-3 font-semibold text-white transition hover:bg-blue-700"
              @click="goToPackingList"
            >
              ✨ Buat Daftar Perlengkapan
            </button>

            <button
              type="button"
              class="mt-3 w-full rounded-xl border border-[#347bd0] bg-white px-4 py-3 font-semibold text-[#347bd0] transition hover:bg-blue-50"
              @click="exportItineraryPdf"
            >
              🖨 Cetak / Simpan PDF
            </button>

            <button
              type="button"
              class="mt-3 w-full rounded-xl border border-slate-300 px-4 py-3 font-semibold text-slate-600 hover:bg-slate-50"
              @click="startNewItinerary"
            >
              Buat Rencana Perjalanan Baru
            </button>
          </template>
        </section>
      </div>

      <p class="mt-6 text-center text-xs leading-5 text-slate-500">
        TripMate membantu merencanakan perjalanan. Periksa kembali informasi lokasi, harga, dan jam
        operasional sebelum berangkat.
      </p>
    </div>
  </main>
</template>
