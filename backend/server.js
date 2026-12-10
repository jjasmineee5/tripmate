/*
 * ============================================================================
 * FILE: backend/server.js (Server Utama Backend Express.js)
 * FUNGSI: Menjalankan server REST API TripMate (default port 3000), mengatur
 *         CORS, mendaftarkan semua route API (/api/...), serta menangani
 *         endpoint AI dasar (POST /api/itinerary & POST /api/packing-list)
 *         menggunakan Google Gemini API.
 * ============================================================================
 */
const express = require('express')
const db = require('./database')
const { verifyToken } = require('./authMiddleware')
const { createRateLimiter } = require('./rateLimitMiddleware')
const {
  TRIPMATE_SYSTEM_INSTRUCTION,
  sanitizeTextInput,
  validateDestinationInput,
  validateOptionalPreferenceInput,
  sanitizeItineraryDaysForAi,
  wrapUserData,
  extractAiRejection,
} = require('./aiGuardrails')
const cors = require('cors')
require('dotenv').config()
const { GoogleGenAI } = require('@google/genai')

const app = express()
app.set('trust proxy', 1)
const PORT = process.env.PORT || 3000

const allowedOrigins = String(process.env.FRONTEND_URL || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean)

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true)
      }
      return callback(new Error('Origin tidak diizinkan oleh kebijakan CORS.'))
    },
  }),
)
app.use(express.json({ limit: '1mb' }))

const aiRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Terlalu banyak permintaan AI dalam waktu singkat. Coba lagi beberapa menit lagi.',
})

const authRoutes = require('./auth')
const perjalananRoutes = require('./perjalanan')
const adminRoutes = require('./admin')
const destinasiRoutes = require('./destinasi')
const bookingRoutes = require('./bookingRoutes')
const historyRoutes = require('./historyRoutes')
const airportRoutes = require('./airportRoutes')
const flightRoutes = require('./flightRoutes')
const daftarBawaanRoutes = require('./daftarBawaanRoutes')
const rencanaPerjalananRoutes = require('./rencanaPerjalananRoutes')
const premiumRoutes = require('./premiumRoutes')
const premiumNotification = require('./premiumNotification')
const premiumItineraryRoutes = require('./premiumItineraryRoutes')

// ============================================================================
// PENDAFTARAN SEMUA ENDPOINT API BACKEND TRIPMATE
// Setiap prefix URL di bawah diarahkan ke file router masing-masing:
// ============================================================================
app.use('/api/auth', authRoutes) // Login, Register OTP, Google Auth, Lupa Sandi, Profil
app.use('/api/perjalanan', perjalananRoutes) // CRUD Daftar Perjalanan (Perjalanan Saya)
app.use('/api/admin', adminRoutes) // Khusus Admin: lihat daftar pengguna & pemesanan
app.use('/api/destinasi', destinasiRoutes) // Katalog destinasi (publik) & CRUD Admin
app.use('/api/booking', bookingRoutes) // Pemesanan tiket, Midtrans Snap, resume & sync bayar
app.use('/api/history', historyRoutes) // Riwayat pemesanan tiket milik user yang login
app.use('/api/airports', airportRoutes) // Autocomplete pencarian bandara dari airports.csv
app.use('/api/flights', flightRoutes) // Pencarian tiket real-time via SerpApi Google Flights
app.use('/api/daftar-bawaan', daftarBawaanRoutes) // Simpan/ubah/checklist Daftar Perlengkapan ke DB
app.use('/api/itinerary-db', rencanaPerjalananRoutes) // Simpan/muat Rencana Perjalanan ke DB
app.use('/api/premium', premiumRoutes) // Paket langganan, status Premium, transaksi Midtrans
app.use('/api/premium/notification', premiumNotification) // Webhook callback otomatis dari Midtrans
app.use('/api/premium/itinerary', premiumItineraryRoutes) // 5 fitur AI lanjutan khusus akun Premium

// ========================================
// HEALTH CHECK
// ========================================
// Endpoint cek kesehatan server & koneksi MySQL (dipakai untuk monitoring/deploy)
app.get('/api/health', async (req, res) => {
  try {
    await db.query('SELECT 1')
    res.json({
      success: true,
      message: 'Backend TripMate aktif',
      database: 'MySQL connected',
    })
  } catch (error) {
    console.error('Database health check gagal:', error.message)
    res.status(500).json({
      success: false,
      message: 'Database MySQL tidak terhubung',
      code: error.code || 'UNKNOWN',
    })
  }
})

// ========================================
// HELPER FUNCTIONS
// ========================================
function formatDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

function getTripDates(startDate, totalDays) {
  const start = new Date(`${startDate}T12:00:00`)
  return Array.from({ length: totalDays }, (_, index) => {
    const date = new Date(start)
    date.setDate(start.getDate() + index)
    return formatDate(date)
  })
}

function parseGeminiJson(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  try {
    return JSON.parse(cleaned)
  } catch {
    const first = cleaned.indexOf('{')
    const last = cleaned.lastIndexOf('}')
    if (first >= 0 && last > first) {
      return JSON.parse(cleaned.slice(first, last + 1))
    }
    throw new Error('Respons Gemini bukan JSON valid.')
  }
}

function normalizeDays(result) {
  const source = result?.itinerary || result?.data || result
  const days = Array.isArray(source) ? source : source?.days

  if (!Array.isArray(days)) {
    throw new Error('Respons Gemini tidak berisi daftar hari.')
  }

  return days.map((day, index) => ({
    day: Number(day.day) || index + 1,
    date: typeof day.date === 'string' ? day.date : '',
    title: String(day.title || `Hari ${index + 1}`),
    description: String(day.description || ''),
    activities: (Array.isArray(day.activities) ? day.activities : []).map((activity) => {
      const rawCost = activity.estimatedCost
      const parsedCost =
        rawCost !== null && rawCost !== undefined && rawCost !== '' ? Number(rawCost) : null

      return {
        id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
        time: /^\d{2}:\d{2}$/.test(String(activity.time || '')) ? activity.time : '09:00',
        name: String(activity.name || activity.title || 'Aktivitas'),
        location: String(activity.location || ''),
        description: String(activity.description || ''),
        estimatedCost:
          parsedCost !== null && Number.isFinite(parsedCost) ? Math.max(0, parsedCost) : null,
      }
    }),
  }))
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isRetryableGeminiError(error) {
  const status = Number(error?.status || error?.code)
  return [404, 429, 500, 502, 503, 504].includes(status)
}

async function generateItineraryWithRetry(ai, prompt, maxAttempts = 3) {
    const models = [
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.8-flash',
  ]

  for (const model of models) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        console.log(`Mencoba AI model: ${model} (${attempt}/${maxAttempts})`)

        return await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction: TRIPMATE_SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
          },
        })
      } catch (error) {
        if (!isRetryableGeminiError(error)) {
          throw error
        }

        if (attempt < maxAttempts) {
          const delay = 1000 * 2 ** (attempt - 1)

          console.warn(
            `${model} gagal pada percobaan ${attempt}/${maxAttempts}. Retry dalam ${delay / 1000} detik.`,
          )

          await sleep(delay)
        } else {
          console.warn(`${model} gagal setelah ${maxAttempts} percobaan.`)
        }
      }
    }
  }

  throw new Error('Semua model AI gagal menghasilkan respons.')
}

function ensureDailyRoutine(day, index, totalDays, flight) {
  const activities = [...day.activities]
  const text = activities.map((item) => item.name.toLowerCase()).join(' ')
  const isArrivalDay = index === 0 && Boolean(flight?.arrivalTime)
  const isDepartureDay = index === totalDays - 1 && Boolean(flight?.returnDeparture)

  const routine = [
    {
      keywords: ['persiapan pagi', 'bangun', 'mandi', 'bersiap'],
      time: '06:30',
      name: 'Persiapan pagi',
      location: 'Penginapan atau tempat menginap',
      description: 'Bangun, mandi, bersiap, dan memeriksa kebutuhan untuk kegiatan hari ini.',
    },
    {
      keywords: ['sarapan'],
      time: '07:30',
      name: 'Sarapan',
      location: 'Tempat makan lokal atau penginapan',
      description: 'Sarapan sebelum memulai aktivitas.',
    },
    {
      keywords: ['makan siang', 'lunch'],
      time: '12:00',
      name: 'Makan siang',
      location: 'Tempat makan di sekitar area kegiatan',
      description: 'Beristirahat untuk makan siang dan mengisi tenaga.',
    },
    {
      keywords: ['makan malam', 'dinner'],
      time: '19:00',
      name: 'Makan malam',
      location: 'Tempat makan lokal',
      description: 'Makan malam dengan pilihan yang sesuai anggaran perjalanan.',
    },
    {
      keywords: ['istirahat malam', 'persiapan tidur', 'kembali ke penginapan'],
      time: '21:00',
      name: 'Kembali dan beristirahat',
      location: 'Penginapan atau tempat menginap',
      description: 'Akhiri kegiatan dan beristirahat untuk esok hari.',
    },
  ]

  if (!isArrivalDay && !isDepartureDay) {
    routine.forEach((item) => {
      const exists = item.keywords.some((keyword) => text.includes(keyword))
      if (!exists) {
        activities.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          time: item.time,
          name: item.name,
          location: item.location,
          description: item.description,
          estimatedCost: null,
        })
      }
    })
  } else if (isArrivalDay) {
    const exists = activities.some((item) =>
      /kedatangan|tiba|bandara|perjalanan dari bandara/i.test(item.name),
    )

    if (!exists) {
      activities.push({
        id: `${Date.now()}-arrival`,
        time: flight.arrivalTime,
        name: 'Kedatangan dan perjalanan dari bandara',
        location: flight.destination || 'Bandara tujuan',
        description: 'Selesaikan proses kedatangan, ambil bagasi, lalu lanjutkan perjalanan.',
        estimatedCost: null,
      })
    }

    if (!activities.some((item) => /makan malam/i.test(item.name))) {
      activities.push({
        id: `${Date.now()}-arrival-dinner`,
        time: '19:00',
        name: 'Makan malam dan istirahat',
        location: 'Area sekitar tempat menginap',
        description: 'Pilih makan malam yang mudah dijangkau setelah perjalanan.',
        estimatedCost: null,
      })
    }
  } else if (isDepartureDay) {
    const exists = activities.some((item) =>
      /bandara|penerbangan pulang|keberangkatan/i.test(item.name),
    )

    if (!exists) {
      activities.push({
        id: `${Date.now()}-departure`,
        time: '08:00',
        name: 'Berkemas dan persiapan kepulangan',
        location: 'Tempat menginap',
        description:
          'Periksa barang bawaan dan waktu check-out. Sesuaikan perjalanan ke bandara dengan jadwal penerbangan.',
        estimatedCost: null,
      })
    }
  }

  return {
    ...day,
    activities: activities.sort((a, b) => a.time.localeCompare(b.time)),
  }
}

function getPacing(totalDays) {
  if (totalDays <= 3) {
    return 'Buat 6-8 agenda per hari jika realistis, termasuk rutinitas, makan, wisata, dan istirahat.'
  }
  if (totalDays <= 14) {
    return 'Buat 6-8 agenda terstruktur per hari, termasuk rutinitas, makan, perjalanan, kegiatan utama, dan istirahat.'
  }
  if (totalDays <= 30) {
    return 'Buat 5-7 agenda harian dengan variasi kegiatan dan hari santai.'
  }
  return 'Buat 4-7 agenda harian dengan hari istirahat dan waktu bebas.'
}

function getBudgetGuidance(budget) {
  switch (budget) {
    case 'low':
      return `
KATEGORI ANGGARAN: HEMAT
- Prioritaskan tempat wisata gratis atau berbiaya rendah.
- Sarankan transportasi ekonomis jika tersedia.
- Pilih makanan lokal yang terjangkau.
- Hindari aktivitas mahal kecuali relevan dengan preferensi pengguna.
- Jangan mengarang harga pasti atau mengorbankan keselamatan.
`
    case 'medium':
      return `
KATEGORI ANGGARAN: MENENGAH
- Seimbangkan aktivitas gratis dan berbayar.
- Variasikan pilihan kuliner lokal.
- Pertimbangkan biaya, waktu, dan kenyamanan transportasi.
- Jangan mengarang harga pasti.
`
    case 'high':
      return `
KATEGORI ANGGARAN: FLEKSIBEL
- Berikan variasi aktivitas dan kuliner dengan tingkat kenyamanan berbeda.
- Aktivitas premium boleh direkomendasikan jika relevan.
- Pilihan berbiaya rendah tetap boleh dimasukkan.
- Jangan mengarang harga pasti.
`
    default:
      return `
KATEGORI ANGGARAN: BELUM DITENTUKAN
- Buat itinerary dengan biaya seimbang.
- Sertakan aktivitas gratis dan berbayar.
- Jangan menganggap anggaran termasuk tiket pesawat.
`
  }
}

// ========================================
// UC-16: MENGHASILKAN ITINERARY DENGAN AI
// Endpoint ini membutuhkan token login
// ========================================
// Endpoint AI Dasar (Free & Premium): Membuat Rencana Perjalanan harian via Google Gemini API
// Dipanggil dari tombol "Buat Rencana Perjalanan" di src/views/ItineraryView.vue
app.post('/api/itinerary', verifyToken, aiRateLimiter, async (req, res) => {
  try {
    const { destination, startDate, endDate, preferences, budget, flight } = req.body || {}

    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: 'Destinasi, tanggal mulai, dan tanggal selesai wajib diisi.',
      })
    }

    const destCheck = validateDestinationInput(destination)
    if (!destCheck.ok) {
      return res.status(400).json({
        success: false,
        message: destCheck.message,
      })
    }
    const cleanDestination = destCheck.value

    const prefCheck = validateOptionalPreferenceInput(preferences, {
      fieldName: 'Preferensi',
      maxLength: 300,
    })
    if (!prefCheck.ok) {
      return res.status(400).json({
        success: false,
        message: prefCheck.message,
      })
    }
    const cleanPreferences = prefCheck.value || 'Tidak ditentukan'

    const datePattern = /^\d{4}-\d{2}-\d{2}$/
    if (!datePattern.test(startDate) || !datePattern.test(endDate)) {
      return res.status(400).json({
        success: false,
        message: 'Format tanggal harus YYYY-MM-DD.',
      })
    }

    const start = new Date(`${startDate}T12:00:00`)
    const end = new Date(`${endDate}T12:00:00`)

    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      formatDate(start) !== startDate ||
      formatDate(end) !== endDate ||
      endDate < startDate
    ) {
      return res.status(400).json({
        success: false,
        message: 'Tanggal perjalanan tidak valid.',
      })
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        success: false,
        message: 'GEMINI_API_KEY belum diatur di backend/.env.',
      })
    }

    const totalDays = Math.round((end - start) / 86400000) + 1
    if (totalDays < 1 || totalDays > 180) {
      return res.status(400).json({
        success: false,
        message: 'Durasi perjalanan harus antara 1 sampai 180 hari.',
      })
    }

    const allowedBudgets = ['low', 'medium', 'high']
    const selectedBudget = allowedBudgets.includes(budget) ? budget : 'medium'
    const dates = getTripDates(startDate, totalDays)
    const pacing = getPacing(totalDays)
    const budgetGuidance = getBudgetGuidance(selectedBudget)

    const safeFlight =
      flight && typeof flight === 'object'
        ? {
            origin: sanitizeTextInput(flight.origin || '', 100) || 'Tidak tersedia',
            destination: sanitizeTextInput(flight.destination || '', 100) || 'Tidak tersedia',
            departureDate:
              sanitizeTextInput(flight.departureDate || flight.outboundDate || startDate, 20) ||
              startDate,
            departureTime:
              sanitizeTextInput(flight.departureTime || flight.outboundTime || '', 20) ||
              'Tidak tersedia',
            arrivalTime: sanitizeTextInput(flight.arrivalTime || '', 20) || 'Tidak tersedia',
            hasReturnFlight:
              flight.hasReturnFlight === true
                ? true
                : flight.hasReturnFlight === false
                  ? false
                  : null,
            returnDate:
              flight.hasReturnFlight === false
                ? 'Tidak ada tiket pulang yang dipilih'
                : sanitizeTextInput(flight.returnDate || '', 20) || 'Tidak tersedia',
            returnDeparture:
              sanitizeTextInput(flight.returnDeparture || '', 20) || 'Tidak tersedia',
            returnArrival: sanitizeTextInput(flight.returnArrival || '', 20) || 'Tidak tersedia',
          }
        : null

    const userDataBlock = wrapUserData({
      destination: cleanDestination,
      startDate,
      endDate,
      totalDays,
      preferences: cleanPreferences,
      budgetCategory: selectedBudget,
      flight: safeFlight,
    })

    const prompt = `
Buat itinerary harian yang konkret, detail, realistis, dan sesuai data pengguna berikut.

${userDataBlock}

PANDUAN ANGGARAN:
${budgetGuidance}

RITME PERJALANAN:
${pacing}

ATURAN:
1. Buat tepat ${totalDays} hari dengan tanggal berurutan: ${dates.join(', ')}.
2. Setiap hari harus memiliki jadwal dari pagi sampai malam jika realistis.
3. Masukkan persiapan pagi, makan, perjalanan, wisata, waktu bebas, dan istirahat jika sesuai.
4. Usahakan minimal 6 agenda per hari pada hari normal tanpa jadwal tidak realistis.
5. Jelaskan kegiatan secara spesifik.
6. Pilih wisata sesuai destinasi, preferensi, durasi, dan kategori anggaran.
7. Bedakan rekomendasi sesuai anggaran yang dipilih.
8. Jangan mengarang harga pasti, jam operasional, atau waktu tempuh.
9. estimatedCost adalah estimasi biaya aktivitas dalam rupiah; gunakan null jika tidak dapat diperkirakan.
10. Jangan memasukkan harga tiket pesawat ke estimatedCost.
11. Jangan menganggap anggaran aktivitas termasuk tiket pesawat.
12. Sesuaikan hari kedatangan dengan jam tiba jika tersedia.
13. Jika tiket pulang dipilih, beri waktu untuk berkemas dan menuju bandara.
14. Jika tidak ada tiket pulang (atau flight bernilai null), jangan mengarang jadwal penerbangan.
15. Jika jam penerbangan tidak tersedia, jelaskan bahwa waktu perjalanan perlu dikonfirmasi.
16. Waktu harus menggunakan format 24 jam HH:mm dan urut kronologis.
17. Setiap aktivitas wajib memiliki time, name, location, description, dan estimatedCost.
18. Setiap hari wajib memiliki day, date, title, description, dan activities.
19. Jangan mengarang nama tempat spesifik jika tidak yakin tempat tersebut ada.
20. Balas hanya dengan JSON valid tanpa Markdown.

FORMAT JSON:
{
  "days": [
    {
      "day": 1,
      "date": "${startDate}",
      "title": "Judul hari",
      "description": "Ringkasan kegiatan hari ini",
      "activities": [
        {
          "time": "07:00",
          "name": "Persiapan pagi",
          "location": "Tempat menginap",
          "description": "Bersiap untuk aktivitas hari ini.",
          "estimatedCost": null
        }
      ]
    }
  ]
}
`

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
    const response = await generateItineraryWithRetry(ai, prompt, 3)
    const parsed = parseGeminiJson(response.text || '')

    const rejection = extractAiRejection(parsed)
    if (rejection) {
      return res.status(400).json({
        success: false,
        message: rejection,
      })
    }

    const days = normalizeDays(parsed)

    if (days.length !== totalDays) {
      return res.status(502).json({
        success: false,
        message: `AI menghasilkan ${days.length} hari, padahal diminta ${totalDays}. Silakan generate ulang.`,
      })
    }

    const invalid = days.some((day, index) => day.day !== index + 1 || day.date !== dates[index])
    if (invalid) {
      return res.status(502).json({
        success: false,
        message: 'Tanggal atau nomor hari dari AI tidak sesuai. Silakan generate ulang.',
      })
    }

    const completedDays = days.map((day, index) =>
      ensureDailyRoutine(day, index, totalDays, flight),
    )

    if (!completedDays.some((day) => day.activities.length > 0)) {
      return res.status(502).json({
        success: false,
        message: 'AI belum menghasilkan aktivitas. Silakan generate ulang.',
      })
    }

    return res.json({
      success: true,
      itinerary: { days: completedDays },
    })
  } catch (error) {
    const status = Number(error?.status || error?.code)
    console.error('Gagal membuat itinerary:', status || '', error?.message || error)

    if ([429, 500, 502, 503, 504].includes(status)) {
      return res.status(503).json({
        success: false,
        message:
          'Layanan AI sedang sibuk atau sementara tidak tersedia. Tunggu sebentar, lalu coba lagi.',
      })
    }

    return res.status(500).json({
      success: false,
      message: error.message || 'Terjadi kesalahan saat membuat itinerary.',
    })
  }
})

// ========================================
// UC-15: MENGHASILKAN PACKING LIST DENGAN AI
// Endpoint ini membutuhkan token login
// ========================================
// Endpoint AI Dasar (Free & Premium): Membuat Daftar Perlengkapan otomatis via Google Gemini API
// Dipanggil dari tombol "Buat Daftar Perlengkapan" di src/views/PackingListView.vue
app.post('/api/packing-list', verifyToken, aiRateLimiter, async (req, res) => {
  try {
    const { destination, duration, tripType, flight, itinerary } = req.body || {}

    const destCheck = validateDestinationInput(destination)
    if (!destCheck.ok) {
      return res.status(400).json({
        success: false,
        message: destCheck.message,
      })
    }
    const cleanDestination = destCheck.value

    const totalDays = Number(duration)
    if (!Number.isInteger(totalDays) || totalDays < 1 || totalDays > 90) {
      return res.status(400).json({
        success: false,
        message: 'Durasi perjalanan harus antara 1 sampai 90 hari.',
      })
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        success: false,
        message: 'GEMINI_API_KEY belum diatur di backend/.env.',
      })
    }

    const allowedTypes = ['liburan', 'bisnis', 'petualangan', 'keluarga', 'pantai', 'pegunungan']
    const selectedType = allowedTypes.includes(tripType) ? tripType : 'liburan'

    const flightInfo =
      flight && typeof flight === 'object'
        ? {
            origin: String(flight.origin || '').slice(0, 100),
            destination: String(flight.destination || '').slice(0, 100),
            departureDate: String(flight.departureDate || '').slice(0, 20),
            departureTime: String(flight.departureTime || '').slice(0, 20),
            arrivalTime: String(flight.arrivalTime || '').slice(0, 20),
            airline: String(flight.airline || '').slice(0, 100),
            flightNumber: String(flight.flightNumber || '').slice(0, 50),
            hasReturnFlight: Boolean(flight.hasReturnFlight),
            returnDate: String(flight.returnDate || '').slice(0, 20),
          }
        : null

    const source = itinerary?.itinerary || itinerary
    const rawDays = Array.isArray(source?.days) ? source.days : Array.isArray(source) ? source : []

    let itineraryDays = []
    if (rawDays.length > 0) {
      const sanitizedItin = sanitizeItineraryDaysForAi(rawDays, 90)
      if (!sanitizedItin.ok) {
        return res.status(400).json({
          success: false,
          message: sanitizedItin.message,
        })
      }
      itineraryDays = sanitizedItin.days
    }

    const hasItinerary = itineraryDays.some((day) => day.activities.length > 0)

    const packingUserData = wrapUserData({
      destination: cleanDestination,
      durationDays: totalDays,
      tripType: selectedType,
      flight: flightInfo,
      itineraryDays: hasItinerary ? itineraryDays : null,
    })

    const prompt = `
Buat daftar barang bawaan yang perlu disiapkan secara praktis, natural, dan personal berdasarkan data perjalanan berikut.

${packingUserData}

ATURAN:
1. Gunakan bahasa Indonesia yang natural dan jelas.
2. Sesuaikan jumlah pakaian dengan durasi perjalanan.
3. Pertimbangkan dokumen, pakaian, perlengkapan mandi, elektronik, kebutuhan pribadi, dan perlengkapan aktivitas jika relevan.
4. Sesuaikan barang dengan destinasi dan kegiatan itinerary (jika itineraryDays tersedia). Jangan menyarankan perlengkapan aktivitas yang tidak didukung itinerary.
5. Jangan menganggap kondisi cuaca tertentu sebagai fakta jika tidak diketahui.
6. Hindari duplikasi dan barang yang tidak diperlukan.
7. Jangan menjadikan obat resep tertentu sebagai kebutuhan wajib.
8. Jika flight tersedia, pertimbangkan dokumen dan kebutuhan selama penerbangan, tetapi jangan mengarang aturan bagasi maskapai atau jadwal pulang jika tidak tercatat.
9. Buat sekitar 15-30 barang yang relevan; jangan menambah barang hanya demi jumlah.
10. Nama barang harus spesifik, misalnya "3 kaos untuk aktivitas harian", bukan hanya "Baju".
11. Kelompokkan barang ke kategori seperti Pakaian, Dokumen, Elektronik, Perlengkapan Pribadi, Kesehatan, dan Perlengkapan Aktivitas.
12. Setiap barang harus memiliki category dan name.
13. Balas hanya dengan JSON valid tanpa Markdown.

FORMAT JSON:
{
  "items": [
    { "category": "Pakaian", "name": "3 kaos untuk aktivitas harian" },
    { "category": "Dokumen", "name": "Kartu identitas" }
  ]
}
`

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
    const response = await generateItineraryWithRetry(ai, prompt, 3)
    const result = parseGeminiJson(response.text || '')

    const rejection = extractAiRejection(result)
    if (rejection) {
      return res.status(400).json({
        success: false,
        message: rejection,
      })
    }

    if (!Array.isArray(result.items)) {
      return res.status(502).json({
        success: false,
        message: 'AI tidak menghasilkan daftar barang yang valid. Silakan coba lagi.',
      })
    }

    const seen = new Set()
    const items = result.items
      .map((item) => {
        const name = (typeof item === 'string' ? item : item?.name || item?.item || '').trim()

        const category = (
          typeof item === 'object' && item ? item.category || 'Lainnya' : 'Lainnya'
        ).trim()

        const key = name.toLocaleLowerCase('id-ID')
        if (!name || name.length > 150 || seen.has(key)) return null

        seen.add(key)
        return {
          category: category.slice(0, 50),
          name,
        }
      })
      .filter(Boolean)
      .slice(0, 40)

    if (items.length === 0) {
      return res.status(502).json({
        success: false,
        message: 'AI belum menghasilkan barang bawaan. Silakan coba lagi.',
      })
    }

    return res.json({
      success: true,
      items,
      context: {
        usedFlight: Boolean(flightInfo),
        usedItinerary: hasItinerary,
      },
    })
  } catch (error) {
    const status = Number(error?.status || error?.code)
    console.error('Gagal membuat packing list:', status || '', error?.message || error)

    if ([429, 500, 502, 503, 504].includes(status)) {
      return res.status(503).json({
        success: false,
        message:
          'Layanan AI sedang sibuk atau sementara tidak tersedia. Tunggu sebentar, lalu coba lagi.',
      })
    }

    return res.status(500).json({
      success: false,
      message: error.message || 'Terjadi kesalahan saat membuat packing list.',
    })
  }
})

// ========================================
// START SERVER
// ========================================
app.listen(PORT, () => {
  console.log(`Backend TripMate berjalan di http://localhost:${PORT}`)
})
