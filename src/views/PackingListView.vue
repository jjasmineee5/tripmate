<!--
  ============================================================================
  FILE: src/views/PackingListView.vue (Daftar Perlengkapan — Route: /packing-list)
  FUNGSI: Membuat daftar barang bawaan otomatis dengan AI atau manual, menandai
          checklist barang yang sudah dikemas, dan menyimpannya ke database per trip.
  ============================================================================
-->
<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter, useRoute, onBeforeRouteLeave } from 'vue-router'

const router = useRouter()
const route = useRoute()
const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')

const tripId = ref('')
const activeTripTitle = ref('')
const tripContextInvalid = ref(false)
const isLoadingDB = ref(false)
const isSavingDB = ref(false)
let loadVersion = 0
let saveTimer = null
let isHydrating = false

function getCurrentUser() {
  try {
    return JSON.parse(localStorage.getItem('tripmate-current-user') || '{}')
  } catch {
    return {}
  }
}

function getUserId() {
  const user = getCurrentUser()
  return user.id ?? user.id_pengguna ?? 'unknown'
}

function getStandaloneStorageKey() {
  return `tripmate-packing-standalone-user-${getUserId()}`
}

function getItineraryStorageKey() {
  return `tripmate-itinerary-user-${getUserId()}`
}

function getBookingPackingStorageKey(bookingId) {
  return bookingId ? `tripmate-packing-user-${getUserId()}-booking-${bookingId}` : null
}

function getBookingItineraryStorageKey(bookingId) {
  return bookingId ? `tripmate-itinerary-user-${getUserId()}-booking-${bookingId}` : null
}

function extractFlightContext(savedFlight) {
  const outbound = savedFlight?.outboundFlight || savedFlight || null
  if (!outbound || (!outbound.origin && !outbound.destination && !outbound.airline)) return null
  const returning = savedFlight?.returnFlight || null
  return {
    origin: outbound.origin || '',
    destination: outbound.destination || '',
    departureDate: outbound.departureDate || '',
    departureTime: outbound.departure || outbound.departureTime || '',
    arrivalTime: outbound.arrival || outbound.arrivalTime || '',
    airline: outbound.airline || '',
    flightNumber: outbound.code || outbound.flightNumber || '',
    hasReturnFlight: Boolean(returning),
    returnDate: returning?.departureDate || '',
  }
}

const activeBookingId = ref('')

const destination = ref('')
const duration = ref(3)
const tripType = ref('liburan')
const newItem = ref('')
const items = ref([])
const loaded = ref(false)
const isGenerating = ref(false)
const errorMessage = ref('')
const successMessage = ref('')

// State untuk mengubah item (UC-012)
const editingItemId = ref(null)
const editingItemName = ref('')

const linkedContext = ref({
  hasFlight: false,
  hasItinerary: false,
  flight: null,
  itinerary: null,
})

const allowedTripTypes = ['liburan', 'bisnis', 'petualangan', 'keluarga', 'pantai', 'pegunungan']

function readStorage(key) {
  try {
    const value = localStorage.getItem(key)
    return value ? JSON.parse(value) : null
  } catch {
    return null
  }
}

function validDate(value) {
  if (typeof value !== 'string') return false
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T12:00:00`).getTime())
}

function getDuration(startDate, endDate) {
  if (!validDate(startDate) || !validDate(endDate)) return null

  const start = new Date(`${startDate}T12:00:00`)
  const end = new Date(`${endDate}T12:00:00`)
  const days = Math.round((end - start) / 86400000) + 1

  return Number.isInteger(days) && days > 0 && days <= 90 ? days : null
}

function getItineraryContext(savedItinerary) {
  if (!savedItinerary || typeof savedItinerary !== 'object') {
    return null
  }

  const source = savedItinerary.itinerary || savedItinerary
  const days = Array.isArray(source.days) ? source.days : Array.isArray(source) ? source : []

  if (days.length === 0) return null

  return {
    destination: savedItinerary.destination || source.destination || '',
    startDate: savedItinerary.startDate || source.startDate || days[0]?.date || '',
    endDate: savedItinerary.endDate || source.endDate || days[days.length - 1]?.date || '',
    days: days.map((day, index) => ({
      day: Number(day.day) || index + 1,
      date: day.date || '',
      title: day.title || `Hari ${index + 1}`,
      description: day.description || '',
      activities: (Array.isArray(day.activities) ? day.activities : [])
        .map((activity) => ({
          time: activity.time || '',
          name: activity.name || activity.title || '',
          location: activity.location || '',
          description: activity.description || '',
        }))
        .filter((activity) => activity.name || activity.location || activity.description),
    })),
  }
}

function resetAllState() {
  clearTimeout(saveTimer)
  saveTimer = null
  loaded.value = false
  tripId.value = ''
  activeBookingId.value = ''
  activeTripTitle.value = ''
  tripContextInvalid.value = false
  destination.value = ''
  duration.value = 3
  tripType.value = 'liburan'
  items.value = []
  editingItemId.value = null
  editingItemName.value = ''
  errorMessage.value = ''
  successMessage.value = ''
  linkedContext.value = {
    hasFlight: false,
    hasItinerary: false,
    flight: null,
    itinerary: null,
  }
}

async function loadTripContextAndPackingList(requestedTripId, version) {
  const token = localStorage.getItem('tripmate-token')
  if (!token) {
    errorMessage.value = 'Sesi login tidak ditemukan. Silakan login kembali.'
    router.push('/login')
    return
  }

  const parsedId = Number(requestedTripId)
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    tripContextInvalid.value = true
    errorMessage.value = 'ID perjalanan tidak valid.'
    return
  }

  tripId.value = String(parsedId)
  isLoadingDB.value = true

  try {
    // 1. Ambil daftar perjalanan pengguna untuk memastikan kepemilikan dan detail trip
    const tripsRes = await fetch(`${API_ORIGIN}/api/perjalanan`, {
      headers: { Authorization: `Bearer ${token}` },
    })

    if (tripsRes.status === 401) {
      localStorage.removeItem('tripmate-token')
      localStorage.removeItem('tripmate-current-user')
      router.push('/login')
      return
    }

    const tripsJson = await tripsRes.json().catch(() => ({}))
    if (!tripsRes.ok || tripsJson.success === false) {
      throw new Error(tripsJson.message || 'Gagal memverifikasi data perjalanan.')
    }

    if (version !== loadVersion) return

    const tripsList = Array.isArray(tripsJson.data) ? tripsJson.data : []
    const matchedTrip = tripsList.find((t) => Number(t.id_perjalanan) === parsedId)

    if (!matchedTrip) {
      tripContextInvalid.value = true
      items.value = []
      errorMessage.value = 'Perjalanan tidak ditemukan atau bukan milik akun kamu.'
      return
    }

    activeTripTitle.value = matchedTrip.judul || ''
    destination.value = matchedTrip.tujuan_perjalanan || String(route.query.destination || '').trim()

    const tripStart = matchedTrip.tanggal_mulai ? String(matchedTrip.tanggal_mulai).slice(0, 10) : ''
    const tripEnd = matchedTrip.tanggal_selesai ? String(matchedTrip.tanggal_selesai).slice(0, 10) : ''
    const calcDuration = getDuration(tripStart, tripEnd)
    const queryDuration = Number(route.query.duration)

    if (calcDuration) {
      duration.value = calcDuration
    } else if (Number.isInteger(queryDuration) && queryDuration >= 1 && queryDuration <= 90) {
      duration.value = queryDuration
    } else {
      duration.value = 3
    }

    const dbType = String(matchedTrip.tipe_perjalanan || '').toLowerCase()
    const queryType = String(route.query.tripType || '').toLowerCase()
    if (allowedTripTypes.includes(dbType)) {
      tripType.value = dbType
    } else if (allowedTripTypes.includes(queryType)) {
      tripType.value = queryType
    } else {
      tripType.value = 'liburan'
    }

    // 2. Ambil daftar bawaan, itinerary trip ini, dan booking flight trip ini secara paralel
    const [packingRes, itinRes, historyRes] = await Promise.all([
      fetch(`${API_ORIGIN}/api/daftar-bawaan/${parsedId}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch(`${API_ORIGIN}/api/itinerary-db/${parsedId}`, {
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => null),
      fetch(`${API_ORIGIN}/api/history`, {
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => null),
    ])

    if (version !== loadVersion) return

    const packingJson = await packingRes.json().catch(() => ({}))
    if (!packingRes.ok) {
      throw new Error(packingJson.message || 'Gagal mengambil daftar bawaan.')
    }

    if (packingJson.daftar && Array.isArray(packingJson.items)) {
      items.value = packingJson.items.map((item) => ({
        id: item.id_item,
        name: item.nama,
        category: item.kategori || 'Lainnya',
        packed: Boolean(item.status_pemeriksaan),
      }))
    } else {
      items.value = []
    }

    // Konteks itinerary khusus trip ini (tidak pernah mengambil dari trip lain)
    let tripItinerary = null
    if (itinRes && itinRes.ok) {
      const itinJson = await itinRes.json().catch(() => ({}))
      if (itinJson.success && itinJson.data) {
        tripItinerary = getItineraryContext(itinJson.data)
      }
    }

    // Konteks penerbangan khusus yang terhubung ke trip ini
    let tripFlight = null
    if (historyRes && historyRes.ok) {
      const historyJson = await historyRes.json().catch(() => ({}))
      const bookings = Array.isArray(historyJson.data) ? historyJson.data : []
      const linkedBooking = bookings.find((b) => Number(b.id_perjalanan) === parsedId)
      if (linkedBooking) {
        tripFlight = {
          origin: linkedBooking.bandara_keberangkatan || '',
          destination: linkedBooking.bandara_kedatangan || '',
          departureDate: String(linkedBooking.waktu_keberangkatan || '').slice(0, 10),
          departureTime: String(linkedBooking.waktu_keberangkatan || '').slice(11, 16),
          arrivalTime: String(linkedBooking.waktu_kedatangan || '').slice(11, 16),
          airline: linkedBooking.maskapai || '',
          flightNumber: linkedBooking.kode_penerbangan || '',
          hasReturnFlight: Boolean(linkedBooking.id_penerbangan_pulang),
          returnDate: linkedBooking.waktu_keberangkatan_pulang
            ? String(linkedBooking.waktu_keberangkatan_pulang).slice(0, 10)
            : '',
        }
      }
    }

    if (!tripFlight && (route.query.fromBooking === 'true' || route.query.bookingId)) {
      tripFlight = extractFlightContext(readStorage('tripmate-selected-flight'))
    }

    linkedContext.value = {
      hasFlight: Boolean(tripFlight),
      hasItinerary: Boolean(tripItinerary),
      flight: tripFlight,
      itinerary: tripItinerary,
    }
  } catch (error) {
    if (version !== loadVersion) return
    tripContextInvalid.value = true
    items.value = []
    errorMessage.value = error.message || 'Gagal memuat daftar dari database.'
  } finally {
    if (version === loadVersion) {
      isLoadingDB.value = false
    }
  }
}

function loadStandaloneMode() {
  // Mode mandiri / dari booking tanpa tripId: tidak pernah mengambil tripId lama atau data trip lain
  const savedStandalone = readStorage(getStandaloneStorageKey())
  const savedFlight = readStorage('tripmate-selected-flight')
  const queryBookingId = route.query.bookingId ? String(route.query.bookingId).trim() : ''

  if (route.query.fromBooking === 'true') {
    const resolvedBookingId = queryBookingId || String(savedFlight?.sourceBookingId || '').trim()
    activeBookingId.value = resolvedBookingId

    const queryDest = String(route.query.destination || '').trim()
    const queryDur = Number(route.query.duration)
    const flightContext = extractFlightContext(savedFlight)

    const bookingItinKey = getBookingItineraryStorageKey(resolvedBookingId)
    const savedItinerary =
      (bookingItinKey ? readStorage(bookingItinKey) : null) || readStorage(getItineraryStorageKey())
    const itinerary = getItineraryContext(savedItinerary)

    const bookingPackKey = getBookingPackingStorageKey(resolvedBookingId)
    const savedForBooking = bookingPackKey ? readStorage(bookingPackKey) : null

    destination.value = savedForBooking?.destination || queryDest || flightContext?.destination || ''
    if (savedForBooking?.duration) {
      duration.value = Number(savedForBooking.duration) || 3
    } else if (Number.isInteger(queryDur) && queryDur >= 1 && queryDur <= 90) {
      duration.value = queryDur
    } else {
      duration.value = getDuration(flightContext?.departureDate, flightContext?.returnDate) || 3
    }

    if (savedForBooking?.tripType && allowedTripTypes.includes(savedForBooking.tripType)) {
      tripType.value = savedForBooking.tripType
    }

    linkedContext.value = {
      hasFlight: Boolean(flightContext),
      hasItinerary: Boolean(itinerary),
      flight: flightContext,
      itinerary,
    }
    items.value = Array.isArray(savedForBooking?.items) ? savedForBooking.items : []
    return
  }

  if (route.query.fromItinerary === 'true') {
    const resolvedBookingId = queryBookingId || String(savedFlight?.sourceBookingId || '').trim()
    activeBookingId.value = resolvedBookingId

    const queryDest = String(route.query.destination || '').trim()
    const queryDur = Number(route.query.duration)
    const flightContext = extractFlightContext(savedFlight)

    const bookingItinKey = getBookingItineraryStorageKey(resolvedBookingId)
    const savedItinerary =
      (bookingItinKey ? readStorage(bookingItinKey) : null) || readStorage(getItineraryStorageKey())
    const itinerary = getItineraryContext(savedItinerary)

    const bookingPackKey = getBookingPackingStorageKey(resolvedBookingId)
    const savedForBooking = bookingPackKey ? readStorage(bookingPackKey) : null

    destination.value = queryDest || itinerary?.destination || flightContext?.destination || ''
    if (Number.isInteger(queryDur) && queryDur >= 1 && queryDur <= 90) {
      duration.value = queryDur
    } else {
      duration.value = getDuration(itinerary?.startDate, itinerary?.endDate) || 3
    }

    linkedContext.value = {
      hasFlight: Boolean(flightContext),
      hasItinerary: Boolean(itinerary),
      flight: flightContext,
      itinerary,
    }

    if (savedForBooking && Array.isArray(savedForBooking.items) && savedForBooking.items.length > 0) {
      items.value = savedForBooking.items
    } else {
      items.value = []
    }
    return
  }

  // Dibuka langsung dari navbar (tanpa tripId / bookingId): selalu mulai bersih untuk daftar baru
  // (konsisten dengan halaman Rencana Perjalanan agar bekas generate sebelumnya tidak nyangkut)
  items.value = []
}

async function initPackingList() {
  const version = ++loadVersion
  isHydrating = true
  resetAllState()

  const queryTripId = route.query.tripId ? String(route.query.tripId).trim() : ''

  if (queryTripId) {
    await loadTripContextAndPackingList(queryTripId, version)
  } else {
    loadStandaloneMode()
  }

  // Pulihkan draft sessionStorage jika refresh di halaman yang sama
  // (draft otomatis dihapus oleh onBeforeRouteLeave saat pindah halaman)
  if (version === loadVersion) {
    try {
      const savedDraft = JSON.parse(sessionStorage.getItem(PACKING_DRAFT_KEY) || 'null')
      if (savedDraft && savedDraft.routeKey === route.fullPath) {
        if (typeof savedDraft.destination === 'string') destination.value = savedDraft.destination
        if (Number.isInteger(savedDraft.duration) && savedDraft.duration >= 1 && savedDraft.duration <= 90) {
          duration.value = savedDraft.duration
        }
        if (allowedTripTypes.includes(savedDraft.tripType)) tripType.value = savedDraft.tripType
        if (typeof savedDraft.newItem === 'string') newItem.value = savedDraft.newItem
        if (Array.isArray(savedDraft.items) && savedDraft.items.length > 0) {
          items.value = savedDraft.items
        }
      }
    } catch {
      // Abaikan jika sessionStorage tidak tersedia
    }
  }

  if (version === loadVersion) {
    isHydrating = false
    loaded.value = true
  }
}

function saveStandaloneToStorage() {
  if (tripId.value) return
  try {
    const bookingPackKey = getBookingPackingStorageKey(activeBookingId.value)

    if (items.value.length === 0) {
      if (bookingPackKey) {
        localStorage.removeItem(bookingPackKey)
      } else {
        localStorage.removeItem(getStandaloneStorageKey())
      }
      return
    }
    const payload = JSON.stringify({
      destination: destination.value.trim(),
      duration: Number(duration.value) || 3,
      tripType: tripType.value,
      items: items.value,
      updatedAt: new Date().toISOString(),
    })
    // Jika berasal dari booking, simpan khusus per bookingId tanpa mencemari halaman mandiri
    if (bookingPackKey) {
      localStorage.setItem(bookingPackKey, payload)
    } else {
      localStorage.setItem(getStandaloneStorageKey(), payload)
    }
  } catch {
    errorMessage.value = 'Daftar perlengkapan mandiri tidak dapat disimpan di browser.'
  }
}

async function savePackingListToDB(targetTripId = tripId.value) {
  if (!targetTripId || tripContextInvalid.value || !loaded.value) return

  const token = localStorage.getItem('tripmate-token')
  if (!token) return

  isSavingDB.value = true

  try {
    const response = await fetch(`${API_ORIGIN}/api/daftar-bawaan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        id_perjalanan: Number(targetTripId),
        judul: `Daftar Bawaan - ${destination.value || activeTripTitle.value || 'Perjalanan'}`,
        deskripsi: `Daftar perlengkapan untuk ${destination.value || 'perjalanan'}`,
        items: items.value.map((item) => ({
          nama: item.name,
          kategori: item.category || 'Lainnya',
          status_pemeriksaan: item.packed ? 1 : 0,
        })),
      }),
    })

    const data = await response.json().catch(() => ({}))

    if (!response.ok) {
      throw new Error(data.message || 'Gagal menyimpan daftar bawaan.')
    }
    return true
  } catch (error) {
    console.error('Gagal menyimpan daftar ke database:', error.message)
    errorMessage.value = error.message || 'Daftar gagal disimpan ke database.'
    return false
  } finally {
    isSavingDB.value = false
  }
}

async function savePackingChanges() {
  if (isSavingDB.value || tripContextInvalid.value) return
  clearTimeout(saveTimer)
  errorMessage.value = ''
  successMessage.value = ''

  if (tripId.value) {
    const ok = await savePackingListToDB(tripId.value)
    if (ok) {
      successMessage.value = 'Perubahan daftar perlengkapan berhasil disimpan ke database.'
    }
  } else {
    saveStandaloneToStorage()
    if (!errorMessage.value) {
      successMessage.value = 'Perubahan daftar perlengkapan berhasil disimpan.'
    }
  }
}

function schedulePersist() {
  if (!loaded.value || isHydrating || tripContextInvalid.value) return

  if (tripId.value) {
    const capturedTripId = tripId.value
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      if (tripId.value === capturedTripId && !tripContextInvalid.value) {
        savePackingListToDB(capturedTripId)
      }
    }, 350)
  } else {
    saveStandaloneToStorage()
  }
}

onMounted(() => {
  initPackingList()
})

onUnmounted(() => {
  clearTimeout(saveTimer)
})

const PACKING_DRAFT_KEY = 'tripmate-draft-packing'

watch(
  [destination, duration, tripType, newItem, items],
  () => {
    if (!loaded.value || isHydrating) return
    try {
      sessionStorage.setItem(
        PACKING_DRAFT_KEY,
        JSON.stringify({
          routeKey: route.fullPath,
          destination: destination.value,
          duration: Number(duration.value) || 3,
          tripType: tripType.value,
          newItem: newItem.value,
          items: items.value,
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
    sessionStorage.removeItem(PACKING_DRAFT_KEY)
  } catch {
    // Abaikan error penghapusan
  }
})

watch(
  () => [route.query.tripId, route.query.fromItinerary, route.query.fromBooking],
  () => {
    initPackingList()
  },
)

watch(
  items,
  () => {
    schedulePersist()
  },
  { deep: true },
)

const packedCount = computed(() => items.value.filter((item) => item.packed).length)

const progress = computed(() => {
  if (items.value.length === 0) return 0
  return Math.round((packedCount.value / items.value.length) * 100)
})

async function generatePackingList() {
  errorMessage.value = ''
  successMessage.value = ''

  if (tripContextInvalid.value) {
    errorMessage.value = 'Perjalanan tidak valid. Pilih perjalanan yang benar dari Perjalanan Saya.'
    return
  }

  if (!destination.value.trim()) {
    errorMessage.value = 'Masukkan tujuan perjalanan terlebih dahulu.'
    return
  }

  if (
    !Number.isInteger(Number(duration.value)) ||
    Number(duration.value) < 1 ||
    Number(duration.value) > 90
  ) {
    errorMessage.value = 'Durasi perjalanan harus antara 1 sampai 90 hari.'
    return
  }

  const token = localStorage.getItem('tripmate-token')

  if (!token) {
    errorMessage.value = 'Sesi login tidak ditemukan. Silakan login kembali.'
    router.push('/login')
    return
  }

  isGenerating.value = true

  try {
    const response = await fetch(`${API_ORIGIN}/api/packing-list`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        destination: destination.value.trim(),
        duration: Number(duration.value),
        tripType: tripType.value,
        flight: linkedContext.value.flight,
        itinerary: linkedContext.value.itinerary,
      }),
    })

    const data = await response.json().catch(() => ({}))

    if (response.status === 401) {
      localStorage.removeItem('tripmate-token')
      localStorage.removeItem('tripmate-current-user')
      router.push('/login')
      throw new Error('Sesi login berakhir. Silakan login kembali.')
    }

    if (!response.ok) {
      throw new Error(data.message || 'Gagal membuat daftar perlengkapan.')
    }

    const generatedItems = Array.isArray(data.items)
      ? data.items
      : Array.isArray(data.packingList)
        ? data.packingList
        : []

    const normalizedItems = generatedItems
      .map((item, index) => {
        const name =
          typeof item === 'string' ? item.trim() : String(item?.name || item?.item || '').trim()

        if (!name) return null

        return {
          id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
          name,
          category: typeof item === 'object' && item?.category ? String(item.category) : 'Lainnya',
          packed: false,
        }
      })
      .filter(Boolean)

    if (normalizedItems.length === 0) {
      throw new Error('AI belum menghasilkan daftar barang. Silakan coba lagi.')
    }

    items.value = normalizedItems

    // Simpan segera agar data tidak hilang bila user langsung refresh
    if (tripId.value) {
      clearTimeout(saveTimer)
      await savePackingListToDB(tripId.value)
    } else {
      saveStandaloneToStorage()
    }

    const sources = []
    if (linkedContext.value.hasFlight) sources.push('tiket')
    if (linkedContext.value.hasItinerary) sources.push('rencana perjalanan')

    successMessage.value = sources.length
      ? `Berhasil menyusun ${normalizedItems.length} barang berdasarkan data ${sources.join(' dan ')} perjalanan.`
      : `Berhasil menyusun ${normalizedItems.length} barang berdasarkan tujuan, durasi, dan jenis perjalanan.`
  } catch (error) {
    errorMessage.value =
      error.message || 'Tidak dapat menghubungi AI. Pastikan backend TripMate sedang berjalan.'
    successMessage.value = ''
  } finally {
    isGenerating.value = false
  }
}

function addItem() {
  if (tripContextInvalid.value) return
  const name = newItem.value.trim()
  if (!name) return

  items.value.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    name,
    category: 'Lainnya',
    packed: false,
  })

  newItem.value = ''
  errorMessage.value = ''
  successMessage.value = 'Barang berhasil ditambahkan.'
}

function startEditItem(item) {
  editingItemId.value = item.id
  editingItemName.value = item.name
}

function cancelEditItem() {
  editingItemId.value = null
  editingItemName.value = ''
}

function saveEditItem(item) {
  const updated = editingItemName.value.trim()
  if (!updated) {
    errorMessage.value = 'Nama barang tidak boleh kosong.'
    return
  }

  item.name = updated.slice(0, 100)
  editingItemId.value = null
  editingItemName.value = ''
  errorMessage.value = ''
  successMessage.value = 'Item barang berhasil diperbarui.'
}

function deleteItem(id) {
  if (!window.confirm('Hapus barang ini dari daftar perlengkapan?')) return
  items.value = items.value.filter((item) => item.id !== id)
  if (editingItemId.value === id) {
    cancelEditItem()
  }
  successMessage.value = 'Barang berhasil dihapus.'
}

function clearItems() {
  if (items.value.length === 0) return

  if (!window.confirm('Hapus semua barang dari daftar perlengkapan ini?')) return

  items.value = []
  cancelEditItem()
  successMessage.value = 'Semua barang berhasil dihapus.'
  errorMessage.value = ''
}

function escapePdfHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Tombol "Simpan PDF": membuka dokumen cetak rapi daftar perlengkapan + status checklist
function exportPackingListPdf() {
  if (!items.value.length) {
    errorMessage.value = 'Belum ada barang untuk dicetak atau disimpan ke PDF.'
    return
  }

  const destLabel = destination.value.trim() || activeTripTitle.value || 'Daftar Perlengkapan TripMate'
  const rowsHtml = items.value
    .map(
      (item, index) => `
        <tr class="${item.packed ? 'packed' : ''}">
          <td style="width:36px;text-align:center;">${index + 1}</td>
          <td style="width:46px;text-align:center;font-size:16px;">${item.packed ? '☑' : '☐'}</td>
          <td>${escapePdfHtml(item.name)}</td>
          <td style="width:110px;text-align:center;">${item.packed ? 'Sudah Dikemas' : 'Belum'}</td>
        </tr>
      `,
    )
    .join('')

  const printWin = window.open('', '_blank', 'width=850,height=700')
  if (!printWin) {
    errorMessage.value = 'Pop-up diblokir browser. Izinkan pop-up untuk menyimpan PDF.'
    return
  }

  printWin.document.write(`<!doctype html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>Daftar Perlengkapan - ${escapePdfHtml(destLabel)} | TripMate</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #1e293b; margin: 0; padding: 28px; background: #fff; }
    .header { border-bottom: 2px solid #347bd0; padding-bottom: 14px; margin-bottom: 18px; }
    .brand { font-size: 12px; font-weight: 700; letter-spacing: 1.5px; color: #347bd0; text-transform: uppercase; }
    h1 { margin: 6px 0 4px; font-size: 24px; color: #263951; }
    .meta { font-size: 13px; color: #475569; margin: 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13.5px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #eef5ff; color: #263951; font-weight: 700; }
    tr.packed td { background: #f0fdf4; color: #475569; }
    .footer { margin-top: 20px; font-size: 11px; color: #64748b; text-align: center; }
    @media print { body { padding: 12px; } }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">TripMate · Daftar Perlengkapan</div>
    <h1>${escapePdfHtml(destLabel)}</h1>
    <p class="meta">Durasi: ${escapePdfHtml(duration.value)} hari &nbsp;|&nbsp; Jenis: ${escapePdfHtml(tripType.value)} &nbsp;|&nbsp; Progres: ${packedCount.value}/${items.value.length} (${progress.value}%)</p>
  </div>
  <table>
    <thead>
      <tr>
        <th style="text-align:center;">No</th>
        <th style="text-align:center;">Cek</th>
        <th>Nama Barang</th>
        <th style="text-align:center;">Status</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="footer">Dicetak dari TripMate — Plan your trip. Enjoy your journey.</div>
</body>
</html>`)
  printWin.document.close()
  printWin.focus()
  setTimeout(() => printWin.print(), 250)
}
</script>

<template>
  <main class="min-h-[70vh] bg-[#dceafa] px-5 py-10 sm:px-8">
    <section class="mx-auto max-w-6xl">
      <div class="mb-8">
        <p class="text-sm font-semibold uppercase tracking-widest text-[#347bd0]">
          Persiapan perjalanan
        </p>
        <h1 class="mt-2 text-3xl font-bold text-[#263951] sm:text-4xl">Daftar Perlengkapan</h1>
        <p class="mt-3 text-[#52657d]">Siapkan barang bawaan berdasarkan rencana perjalananmu.</p>
      </div>

      <div
        class="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(320px,0.9fr)_minmax(0,1.35fr)]"
      >
        <section class="rounded-2xl bg-[#f5f9ff] p-5 shadow-sm sm:p-7 lg:sticky lg:top-24">
        <div class="mb-5 flex items-center gap-3">
          <div
            class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-2xl"
          >
            ✨
          </div>
          <div>
            <h2 class="text-xl font-bold text-[#263951]">Buat Daftar Perlengkapan dengan AI</h2>
            <p class="mt-1 text-sm text-slate-500">
              AI dapat menggunakan informasi tiket dan rencana perjalanan yang tersimpan.
            </p>
          </div>
        </div>

        <div class="mb-5 space-y-2">
          <div
            class="rounded-xl border p-3 text-sm"
            :class="
              linkedContext.hasFlight
                ? 'border-green-200 bg-green-50 text-green-800'
                : 'border-slate-200 bg-white text-slate-500'
            "
          >
            <strong>{{ linkedContext.hasFlight ? '✓' : '○' }} Tiket penerbangan</strong>
            <p class="mt-1">
              {{
                linkedContext.hasFlight
                  ? 'Informasi tiket ditemukan di browser.'
                  : 'Belum ada data tiket yang tersimpan. Kamu tetap bisa melanjutkan.'
              }}
            </p>
          </div>

          <div
            class="rounded-xl border p-3 text-sm"
            :class="
              linkedContext.hasItinerary
                ? 'border-green-200 bg-green-50 text-green-800'
                : 'border-slate-200 bg-white text-slate-500'
            "
          >
            <strong> {{ linkedContext.hasItinerary ? '✓' : '○' }} Rencana Perjalanan </strong>
            <p class="mt-1">
              {{
                linkedContext.hasItinerary
                  ? 'Aktivitas dari rencana perjalanan yang tersimpan ditemukan.'
                  : 'Belum ada rencana perjalanan tersimpan. Kamu tetap bisa membuat daftar.'
              }}
            </p>
          </div>
        </div>

        <form class="space-y-4" @submit.prevent="generatePackingList">
          <label class="block">
            <span class="mb-2 block text-sm font-semibold text-[#263951]"> Tujuan perjalanan </span>
            <input
              v-model="destination"
              type="text"
              required
              maxlength="100"
              placeholder="Contoh: Bali, Jepang, atau Yogyakarta"
              class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
            />
          </label>

          <div class="grid gap-4 sm:grid-cols-2">
            <label class="block">
              <span class="mb-2 block text-sm font-semibold text-[#263951]">
                Durasi perjalanan
              </span>
              <div class="flex items-center gap-3">
                <input
                  v-model.number="duration"
                  type="number"
                  min="1"
                  max="90"
                  required
                  class="w-full min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0]"
                />
                <span class="text-sm text-slate-500">hari</span>
              </div>
            </label>

            <label class="block">
              <span class="mb-2 block text-sm font-semibold text-[#263951]">
                Jenis perjalanan
              </span>
              <select
                v-model="tripType"
                class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0]"
              >
                <option value="liburan">Liburan</option>
                <option value="bisnis">Bisnis</option>
                <option value="petualangan">Petualangan</option>
                <option value="keluarga">Wisata keluarga</option>
                <option value="pantai">Wisata pantai</option>
                <option value="pegunungan">Wisata pegunungan</option>
              </select>
            </label>
          </div>

          <button
            type="submit"
            :disabled="isGenerating"
            class="flex w-full items-center justify-center gap-2 rounded-xl bg-[#347bd0] px-6 py-3 font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span>{{ isGenerating ? '⏳' : '✨' }}</span>
            {{ isGenerating ? 'AI sedang menyusun daftar...' : 'Buat Daftar Perlengkapan' }}
          </button>

          <p class="text-xs leading-5 text-slate-500">
            Pembuatan daftar baru akan mengganti daftar yang sedang tampil jika berhasil. Pastikan
            daftar lama tidak lagi diperlukan sebelum membuat daftar baru.
          </p>
        </form>
      </section>

      <section class="rounded-2xl bg-[#f5f9ff] p-5 shadow-sm sm:p-7">
        <div class="mb-6 flex items-center justify-between gap-4">
          <div>
            <h2 class="text-xl font-bold text-[#263951]">Barang bawaan</h2>
            <p class="mt-1 text-sm text-slate-500">
              {{ packedCount }} dari {{ items.length }} barang sudah dikemas
            </p>
          </div>
          <span class="text-2xl font-bold text-[#347bd0]">{{ progress }}%</span>
        </div>

        <div class="mb-7 h-3 overflow-hidden rounded-full bg-blue-100">
          <div
            class="h-full rounded-full bg-[#347bd0] transition-all duration-300"
            :style="{ width: `${progress}%` }"
          ></div>
        </div>

        <div
          v-if="successMessage"
          role="status"
          class="mb-5 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-700"
        >
          {{ successMessage }}
        </div>

        <div
          v-if="errorMessage"
          role="alert"
          class="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
        >
          {{ errorMessage }}
        </div>

        <form class="mb-6 flex flex-col gap-3 sm:flex-row" @submit.prevent="addItem">
          <input
            v-model="newItem"
            type="text"
            maxlength="150"
            placeholder="Contoh: Baju ganti"
            aria-label="Nama barang"
            class="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
          />
          <button
            type="submit"
            class="rounded-xl bg-[#347bd0] px-6 py-3 font-semibold text-white transition hover:bg-blue-700"
          >
            + Tambah Barang
          </button>
        </form>

        <div
          v-if="items.length === 0"
          class="rounded-xl border border-dashed border-blue-200 p-8 text-center"
        >
          <p class="text-lg font-semibold text-[#263951]">Belum ada barang</p>
          <p class="mt-2 text-sm text-slate-500">
            Buat daftar dengan AI atau tambahkan barang secara manual.
          </p>
        </div>

        <ul v-else class="space-y-3">
          <li
            v-for="item in items"
            :key="item.id"
            class="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4"
          >
            <input
              v-model="item.packed"
              type="checkbox"
              :aria-label="`Tandai ${item.name} sudah dikemas`"
              class="h-5 w-5 shrink-0 accent-[#347bd0]"
            />
            <template v-if="editingItemId === item.id">
              <input
                v-model="editingItemName"
                type="text"
                maxlength="100"
                class="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-[#347bd0]"
                @keyup.enter="saveEditItem(item)"
              />
              <button
                type="button"
                class="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-[#347bd0] transition hover:bg-blue-50"
                @click="saveEditItem(item)"
              >
                Simpan
              </button>
              <button
                type="button"
                class="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100"
                @click="cancelEditItem"
              >
                Batal
              </button>
            </template>
            <template v-else>
              <span
                class="min-w-0 flex-1 break-words text-[#263951]"
                :class="{ 'text-slate-400 line-through': item.packed }"
              >
                {{ item.name }}
              </span>
              <button
                type="button"
                class="shrink-0 rounded-lg px-3 py-2 text-sm font-medium text-[#347bd0] transition hover:bg-blue-50"
                :aria-label="`Ubah ${item.name}`"
                @click="startEditItem(item)"
              >
                Ubah
              </button>
              <button
                type="button"
                class="shrink-0 rounded-lg px-3 py-2 text-sm font-medium text-red-600 transition hover:bg-red-50"
                :aria-label="`Hapus ${item.name}`"
                @click="deleteItem(item.id)"
              >
                Hapus
              </button>
            </template>
          </li>
        </ul>

        <div class="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-4">
          <button
            v-if="items.length > 0"
            type="button"
            class="rounded-xl border border-[#347bd0] bg-white px-4 py-2.5 text-sm font-semibold text-[#347bd0] transition hover:bg-blue-50"
            @click="exportPackingListPdf"
          >
            🖨 Simpan PDF
          </button>

          <button
            v-if="items.length > 0"
            type="button"
            class="rounded-xl border border-red-200 px-4 py-2.5 text-sm font-semibold text-red-600 transition hover:bg-red-50"
            @click="clearItems"
          >
            Hapus Semua Barang
          </button>

          <button
            type="button"
            :disabled="isSavingDB || tripContextInvalid"
            class="rounded-xl bg-[#347bd0] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            @click="savePackingChanges"
          >
            {{ isSavingDB ? 'Menyimpan...' : 'Simpan Perubahan' }}
          </button>
        </div>

        <p class="mt-5 rounded-xl bg-blue-50 p-4 text-sm leading-6 text-blue-800">
          {{
            tripId && !tripContextInvalid
              ? `Daftar dan status checklist untuk perjalanan "${activeTripTitle || destination || 'terpilih'}" tersimpan otomatis ke database.${isSavingDB ? ' Menyimpan...' : ''}`
              : 'Mode daftar mandiri: daftar dan status checklist tersimpan terpisah di browser tanpa mengubah daftar perjalanan di database.'
          }}
        </p>
      </section>
      </div>
    </section>
  </main>
</template>
