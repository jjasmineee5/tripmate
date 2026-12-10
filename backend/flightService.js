/*
 * ============================================================================
 * FILE: backend/flightService.js (Integrasi SerpApi Google Flights + Cache)
 * FUNGSI: Mengambil jadwal dan harga tiket penerbangan domestik & internasional
 *         real-time dari SerpApi Google Flights, menerjemahkan nama kota ke kode
 *         IATA, dan menyimpan hasil ke cache memori selama 45 menit.
 * ============================================================================
 */
const { searchAirportSuggestions } = require('./airportService')

const SERPAPI_BASE_URL = 'https://serpapi.com/search.json'
const FLIGHT_CACHE_TTL_MS = 45 * 60 * 1000 // 45 menit untuk menghemat kuota SerpApi
const MAX_CACHE_ENTRIES = 200
const flightSearchCache = new Map()

function getCachedFlights(cacheKey) {
  const entry = flightSearchCache.get(cacheKey)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    flightSearchCache.delete(cacheKey)
    return null
  }
  return entry.data
}

function setCachedFlights(cacheKey, data) {
  if (flightSearchCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = flightSearchCache.keys().next().value
    if (oldestKey) flightSearchCache.delete(oldestKey)
  }
  flightSearchCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + FLIGHT_CACHE_TTL_MS,
  })
}

function getSerpApiKey() {
  return String(process.env.SERPAPI_API_KEY || '').trim()
}

function resolveIataCode(input) {
  const text = String(input || '').trim()
  if (!text) return null

  const parenMatch = text.match(/\(([A-Z]{3})\)/i)
  if (parenMatch) {
    return parenMatch[1].toUpperCase()
  }

  if (/^[A-Za-z]{3}$/.test(text)) {
    return text.toUpperCase()
  }

  const suggestions = searchAirportSuggestions(text)
  const airport = suggestions.find((item) => item.type === 'airport' && item.iata)
  return airport ? airport.iata.toUpperCase() : null
}

function formatMinutesToDuration(totalMinutes) {
  const mins = Number(totalMinutes)
  if (!Number.isFinite(mins) || mins <= 0) return '-'
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (h && m) return `${h}j ${m}m`
  if (h) return `${h}j`
  return `${m}m`
}

function mapSerpApiCabinClass(cabinClass) {
  switch (String(cabinClass || '').toLowerCase()) {
    case 'premium_economy':
    case 'premium economy':
      return '2'
    case 'business':
      return '3'
    case 'first':
      return '4'
    default:
      return '1'
  }
}

function normalizeCabinLabel(rawClass, requestedCabin) {
  const text = String(rawClass || requestedCabin || 'Economy').toLowerCase()
  if (text.includes('bisnis') || text.includes('business')) return 'Business'
  if (text.includes('premium')) return 'Premium Economy'
  if (text.includes('first') || text.includes('pertama')) return 'First'
  return 'Economy'
}

function mapSerpApiFlight(item, index, passengersCount, requestedCabin) {
  const segments = Array.isArray(item.flights) ? item.flights : []
  const firstSeg = segments[0] || {}
  const lastSeg = segments[segments.length - 1] || firstSeg

  const depRaw = String(firstSeg.departure_airport?.time || '')
  const arrRaw = String(lastSeg.arrival_airport?.time || '')

  const departureDate = depRaw.slice(0, 10)
  const arrivalDate = arrRaw.slice(0, 10) || departureDate
  const departureTime = depRaw.slice(11, 16) || '00:00'
  const arrivalTime = arrRaw.slice(11, 16) || '00:00'

  const airlineName = firstSeg.airline || 'Maskapai'
  const flightCode = String(firstSeg.flight_number || `FL-${index + 1}`).trim()
  const cabinLabel = normalizeCabinLabel(firstSeg.travel_class || item.type, requestedCabin)

  const totalPriceIdr = Number(item.price || 0)
  const perPassengerIdr = Math.round(totalPriceIdr / Math.max(1, passengersCount))
  const layovers = Array.isArray(item.layovers)
    ? item.layovers.map((l) => ({
        id: l.id || '',
        name: l.name || l.id || '',
        duration: formatMinutesToDuration(l.duration),
      }))
    : []
  const stops = layovers.length || Math.max(0, segments.length - 1)

  return {
    id: `serp-${flightCode.replace(/\s+/g, '-')}-${departureDate}-${departureTime}-${index}`,
    airline: airlineName,
    code: flightCode,
    origin: firstSeg.departure_airport?.id || '',
    originName: firstSeg.departure_airport?.name || firstSeg.departure_airport?.id || '',
    destination: lastSeg.arrival_airport?.id || '',
    destinationName: lastSeg.arrival_airport?.name || lastSeg.arrival_airport?.id || '',
    departureDate,
    arrivalDate,
    departure: departureTime,
    arrival: arrivalTime,
    duration: formatMinutesToDuration(item.total_duration ?? firstSeg.duration),
    price: perPassengerIdr,
    totalPrice: totalPriceIdr,
    originalAmount: totalPriceIdr,
    originalCurrency: 'IDR',
    class: cabinLabel,
    stops,
    layovers,
    baggage: Array.isArray(firstSeg.extensions) ? firstSeg.extensions : [],
    sumber_data: 'SerpApi Google Flights',
  }
}

async function searchFlights({ origin, destination, departureDate, passengers = 1, cabinClass }) {
  const apiKey = getSerpApiKey()
  if (!apiKey) {
    const err = new Error('SERPAPI_API_KEY belum dikonfigurasi di backend/.env.')
    err.statusCode = 503
    throw err
  }

  const originIata = resolveIataCode(origin)
  const destIata = resolveIataCode(destination)

  if (!originIata || !destIata) {
    const err = new Error(
      'Kode bandara asal atau tujuan tidak dikenali. Pilih bandara dari daftar saran.',
    )
    err.statusCode = 400
    throw err
  }

  if (originIata === destIata) {
    const err = new Error('Bandara asal dan tujuan harus berbeda.')
    err.statusCode = 400
    throw err
  }

  const count = Math.max(1, Math.min(9, Number(passengers) || 1))
  const cabinCode = mapSerpApiCabinClass(cabinClass)
  const cacheKey = `${originIata}|${destIata}|${departureDate}|${count}|${cabinCode}`

  const cached = getCachedFlights(cacheKey)
  if (cached) {
    return { provider: 'SerpApi Google Flights', flights: cached, cached: true }
  }

  const params = new URLSearchParams({
    engine: 'google_flights',
    departure_id: originIata,
    arrival_id: destIata,
    outbound_date: departureDate,
    type: '2',
    adults: String(count),
    currency: 'IDR',
    hl: 'id',
    gl: 'id',
    travel_class: cabinCode,
    api_key: apiKey,
  })

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 25000)

  let response
  try {
    response = await fetch(`${SERPAPI_BASE_URL}?${params.toString()}`, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
  } catch (networkErr) {
    if (networkErr.name === 'AbortError') {
      const err = new Error(
        'Permintaan ke API penerbangan melebihi batas waktu (timeout). Silakan coba lagi.',
      )
      err.statusCode = 504
      throw err
    }
    const err = new Error('Gagal terhubung ke layanan API penerbangan. Periksa koneksi internet.')
    err.statusCode = 503
    throw err
  } finally {
    clearTimeout(timer)
  }

  const payload = await response.json().catch(() => ({}))

  if (!response.ok || payload.error) {
    const msg = String(payload.error || `SerpApi error (${response.status})`)
    if (response.status === 401 || response.status === 403 || /invalid api key/i.test(msg)) {
      const err = new Error('API key SerpApi tidak valid. Periksa SERPAPI_API_KEY di backend/.env.')
      err.statusCode = 502
      throw err
    }
    if (response.status === 429 || /run out of searches|rate limit/i.test(msg)) {
      const err = new Error('Kuota atau batas permintaan SerpApi tercapai. Coba lagi nanti.')
      err.statusCode = 429
      throw err
    }
    if (/hasn't returned any results|haven't returned any results|no results/i.test(msg)) {
      return { provider: 'SerpApi Google Flights', flights: [] }
    }
    const err = new Error(msg)
    err.statusCode = response.status >= 400 && response.status < 500 ? 400 : 502
    throw err
  }

  const combined = [
    ...(Array.isArray(payload.best_flights) ? payload.best_flights : []),
    ...(Array.isArray(payload.other_flights) ? payload.other_flights : []),
  ]

  const flights = combined
    .filter((item) => Array.isArray(item.flights) && item.flights.length > 0 && Number(item.price) > 0)
    .slice(0, 25)
    .map((item, idx) => mapSerpApiFlight(item, idx, count, cabinClass))

  setCachedFlights(cacheKey, flights)
  return { provider: 'SerpApi Google Flights', flights, cached: false }
}

module.exports = {
  resolveIataCode,
  searchFlights,
}
