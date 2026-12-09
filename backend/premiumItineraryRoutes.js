/*
 * ============================================================================
 * FILE: backend/premiumItineraryRoutes.js (Route 5 Fitur AI Premium — /api/premium-itinerary)
 * FUNGSI: Menyediakan 5 fitur AI lanjutan KHUSUS akun Premium (dijaga verifyPremium):
 *         1. POST /adjust-budget        : Penyesuaian itinerary sesuai anggaran
 *         2. POST /personalize          : Personalisasi preferensi spesifik
 *         3. POST /recommend-activities : Rekomendasi aktivitas tambahan
 *         4. POST /recommend-places     : Rekomendasi tempat makan/kegiatan sekitar
 *         5. POST /alternatives         : Alternatif variasi rencana perjalanan
 * ============================================================================
 */
const express = require('express')
const { GoogleGenAI } = require('@google/genai')
const { verifyToken } = require('./authMiddleware')
const { verifyPremium } = require('./premiumMiddleware')
const { createRateLimiter } = require('./rateLimitMiddleware')

const router = express.Router()

const premiumAiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: 'Terlalu banyak permintaan AI Premium dalam waktu singkat. Coba lagi sebentar lagi.',
})

// Middleware global: SEMUA 5 endpoint di file ini WAJIB login (verifyToken),
// WAJIB akun Premium aktif (verifyPremium -> tolak 403 jika Free), dan dibatasi rate limiter
router.use(verifyToken, verifyPremium, premiumAiLimiter)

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

    throw new Error('Respons AI bukan JSON valid.')
  }
}

// [FITUR PREMIUM 1 / UC-020] Penyesuaian itinerary sesuai target budget pengguna
// Dipanggil dari tombol "Sesuaikan Budget" di src/views/ItineraryView.vue
router.post('/adjust-budget', async (req, res) => {
  try {
    const { itinerary, targetBudget, destination } = req.body || {}
    const sourceDays = Array.isArray(itinerary) ? itinerary : itinerary?.days

    if (!Array.isArray(sourceDays) || sourceDays.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Itinerary yang akan disesuaikan wajib diisi.',
      })
    }

    const budget = Number(targetBudget)

    if (!Number.isFinite(budget) || budget <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Target budget harus berupa angka lebih dari 0.',
      })
    }

    if (typeof destination !== 'string' || !destination.trim() || destination.trim().length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Destinasi perjalanan tidak valid.',
      })
    }

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
    })

    const prompt = `
Kamu adalah AI perencana perjalanan TripMate.

TUGAS:
Sesuaikan itinerary perjalanan pengguna agar lebih sesuai
dengan target budget yang diberikan.

DESTINASI: ${destination.trim()}
TARGET BUDGET: Rp${budget.toLocaleString('id-ID')}

ITINERARY SEBELUM PENYESUAIAN:
${JSON.stringify(sourceDays, null, 2)}

ATURAN:
1. Gunakan bahasa Indonesia yang natural.
2. Pertahankan jumlah hari perjalanan.
3. Pertahankan tanggal dan nomor hari jika tersedia.
4. Sesuaikan aktivitas, lokasi, dan perkiraan biaya agar
   lebih sesuai dengan target budget.
5. Prioritaskan alternatif yang lebih hemat jika diperlukan.
6. Jangan menghilangkan aktivitas penting tanpa alasan.
7. Jangan mengarang harga pasti. Berikan estimasi biaya.
8. Jika target budget tidak realistis, jelaskan keterbatasannya
   melalui deskripsi itinerary.
9. Jangan mengubah struktur JSON.
10. Setiap aktivitas harus memiliki time, name, location,
    description, dan estimatedCost.
11. Balas hanya dengan JSON valid tanpa Markdown.

FORMAT:
{
  "days": [
    {
      "day": 1,
      "date": "",
      "title": "",
      "description": "",
      "activities": [
        {
          "time": "09:00",
          "name": "",
          "location": "",
          "description": "",
          "estimatedCost": 0
        }
      ]
    }
  ]
}
`

  const models = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
]

    let response
    let lastError

    for (const model of models) {
      try {
        response = await ai.models.generateContent({
          model,
          contents: prompt,
        })
        break
      } catch (error) {
        lastError = error
      }
    }

    if (!response) {
      throw lastError || new Error('AI gagal menghasilkan itinerary.')
    }

    const result = parseGeminiJson(response.text || '')

    if (!Array.isArray(result.days) || result.days.length !== sourceDays.length) {
      return res.status(502).json({
        success: false,
        message: 'AI menghasilkan itinerary yang tidak sesuai. Silakan coba lagi.',
      })
    }

    const adjustedDays = result.days.map((day, index) => ({
      day: Number(day.day) || index + 1,
      date: typeof day.date === 'string' ? day.date : '',
      title: String(day.title || `Hari ${index + 1}`),
      description: String(day.description || ''),
      activities: (Array.isArray(day.activities) ? day.activities : []).map((activity) => {
        const cost =
          activity.estimatedCost !== null &&
          activity.estimatedCost !== undefined &&
          activity.estimatedCost !== ''
            ? Number(activity.estimatedCost)
            : null

        return {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          time: /^\d{2}:\d{2}$/.test(String(activity.time || '')) ? activity.time : '09:00',
          name: String(activity.name || 'Aktivitas'),
          location: String(activity.location || ''),
          description: String(activity.description || ''),
          estimatedCost: cost !== null && Number.isFinite(cost) ? Math.max(0, cost) : null,
        }
      }),
    }))

    return res.json({
      success: true,
      message: 'Itinerary berhasil disesuaikan berdasarkan budget.',
      itinerary: {
        days: adjustedDays,
      },
      targetBudget: budget,
    })
  } catch (error) {
    console.error('Gagal menyesuaikan budget itinerary:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Gagal menyesuaikan itinerary berdasarkan budget.',
    })
  }
})

// Helper untuk memanggil Gemini dengan fallback model
async function callGeminiWithFallback(prompt) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY belum diatur di backend/.env.')
  }

  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  const models = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
]
  let lastError

  for (const model of models) {
    try {
      return await ai.models.generateContent({ model, contents: prompt })
    } catch (error) {
      lastError = error
    }
  }

  throw lastError || new Error('AI gagal menghasilkan respons.')
}

function mapNormalizedDays(days) {
  return days.map((day, index) => ({
    day: Number(day.day) || index + 1,
    date: typeof day.date === 'string' ? day.date : '',
    title: String(day.title || `Hari ${index + 1}`),
    description: String(day.description || ''),
    activities: (Array.isArray(day.activities) ? day.activities : []).map((activity) => {
      const cost =
        activity.estimatedCost !== null &&
        activity.estimatedCost !== undefined &&
        activity.estimatedCost !== ''
          ? Number(activity.estimatedCost)
          : null

      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        time: /^\d{2}:\d{2}$/.test(String(activity.time || '')) ? activity.time : '09:00',
        name: String(activity.name || 'Aktivitas'),
        location: String(activity.location || ''),
        description: String(activity.description || ''),
        estimatedCost: cost !== null && Number.isFinite(cost) ? Math.max(0, cost) : null,
      }
    }),
  }))
}

// UC-017: Mempersonalisasi Rencana Perjalanan berdasarkan preferensi lebih spesifik
// [FITUR PREMIUM 2 / UC-017] Personalisasi itinerary berdasarkan preferensi spesifik
// Dipanggil dari tombol "Personalisasi" di src/views/ItineraryView.vue
router.post('/personalize', async (req, res) => {
  try {
    const { itinerary, specificPreferences, destination } = req.body || {}
    const sourceDays = Array.isArray(itinerary) ? itinerary : itinerary?.days

    if (!Array.isArray(sourceDays) || sourceDays.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Itinerary yang akan dipersonalisasi wajib diisi.',
      })
    }

    if (typeof specificPreferences !== 'string' || !specificPreferences.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Preferensi spesifik wajib diisi.',
      })
    }

    if (typeof destination !== 'string' || !destination.trim() || destination.trim().length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Destinasi perjalanan tidak valid.',
      })
    }

    const prompt = `
Kamu adalah AI perencana perjalanan TripMate.
TUGAS: Personalisasi itinerary berikut agar lebih sesuai dengan preferensi spesifik pengguna.
DESTINASI: ${destination.trim()}
PREFERENSI SPESIFIK: ${specificPreferences.trim()}
ITINERARY SAAT INI:
${JSON.stringify(sourceDays, null, 2)}

ATURAN:
1. Gunakan bahasa Indonesia yang natural.
2. Pertahankan jumlah hari (${sourceDays.length} hari), tanggal, dan nomor hari.
3. Sesuaikan aktivitas agar mencerminkan preferensi spesifik pengguna.
4. Balas hanya dengan JSON valid tanpa Markdown.

FORMAT:
{
  "days": [
    {
      "day": 1,
      "date": "",
      "title": "",
      "description": "",
      "activities": [
        { "time": "09:00", "name": "", "location": "", "description": "", "estimatedCost": null }
      ]
    }
  ]
}
`

    const response = await callGeminiWithFallback(prompt)
    const result = parseGeminiJson(response.text || '')

    if (!Array.isArray(result.days) || result.days.length !== sourceDays.length) {
      return res.status(502).json({
        success: false,
        message: 'AI menghasilkan itinerary yang tidak sesuai. Silakan coba lagi.',
      })
    }

    return res.json({
      success: true,
      message: 'Itinerary berhasil dipersonalisasi.',
      itinerary: { days: mapNormalizedDays(result.days) },
    })
  } catch (error) {
    console.error('Gagal mempersonalisasi itinerary:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal mempersonalisasi itinerary.',
    })
  }
})

// UC-018: Mendapatkan Rekomendasi Aktivitas
// [FITUR PREMIUM 3 / UC-018] Rekomendasi aktivitas tambahan sesuai destinasi
// Dipanggil dari tombol "Rekomendasi Aktivitas" di src/views/ItineraryView.vue
router.post('/recommend-activities', async (req, res) => {
  try {
    const { itinerary, preferences, destination } = req.body || {}
    const sourceDays = Array.isArray(itinerary) ? itinerary : itinerary?.days

    if (!Array.isArray(sourceDays) || sourceDays.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Itinerary wajib tersedia untuk mendapatkan rekomendasi aktivitas.',
      })
    }

    if (typeof destination !== 'string' || !destination.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Destinasi perjalanan tidak valid.',
      })
    }

    const prompt = `
Kamu adalah AI perencana perjalanan TripMate.
TUGAS: Berikan 5 rekomendasi aktivitas tambahan yang menarik di ${destination.trim()} berdasarkan preferensi pengguna dan itinerary yang ada.
PREFERENSI: ${typeof preferences === 'string' && preferences.trim() ? preferences.trim() : 'Wisata dan pengalaman lokal'}
ITINERARY:
${JSON.stringify(sourceDays, null, 2)}

Balas hanya dengan JSON valid tanpa Markdown:
{
  "recommendations": [
    {
      "name": "Nama aktivitas",
      "location": "Lokasi",
      "bestTime": "Pagi / Siang / Sore / Malam",
      "description": "Deskripsi singkat aktivitas",
      "estimatedCost": 50000
    }
  ]
}
`

    const response = await callGeminiWithFallback(prompt)
    const result = parseGeminiJson(response.text || '')

    if (!Array.isArray(result.recommendations)) {
      return res.status(502).json({
        success: false,
        message: 'AI tidak mengembalikan rekomendasi aktivitas yang valid.',
      })
    }

    return res.json({
      success: true,
      recommendations: result.recommendations.slice(0, 8),
    })
  } catch (error) {
    console.error('Gagal mendapatkan rekomendasi aktivitas:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal mendapatkan rekomendasi aktivitas.',
    })
  }
})

// UC-019: Mendapatkan Rekomendasi Tempat Makan / Kegiatan di sekitar Rencana Perjalanan
// [FITUR PREMIUM 4 / UC-019] Rekomendasi tempat makan & kegiatan sekitar
// Dipanggil dari tombol "Rekomendasi Tempat Makan/Kegiatan" di src/views/ItineraryView.vue
router.post('/recommend-places', async (req, res) => {
  try {
    const { itinerary, preferences, destination } = req.body || {}
    const sourceDays = Array.isArray(itinerary) ? itinerary : itinerary?.days

    if (!Array.isArray(sourceDays) || sourceDays.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Itinerary wajib tersedia untuk mendapatkan rekomendasi tempat makan/kegiatan.',
      })
    }

    if (typeof destination !== 'string' || !destination.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Destinasi perjalanan tidak valid.',
      })
    }

    const prompt = `
Kamu adalah AI perencana perjalanan TripMate.
TUGAS: Berikan 5 rekomendasi tempat makan atau kegiatan di sekitar lokasi-lokasi pada itinerary di ${destination.trim()}.
PREFERENSI: ${typeof preferences === 'string' && preferences.trim() ? preferences.trim() : 'Kuliner lokal dan kegiatan santai'}
ITINERARY:
${JSON.stringify(sourceDays, null, 2)}

Balas hanya dengan JSON valid tanpa Markdown:
{
  "places": [
    {
      "name": "Nama tempat makan atau kegiatan",
      "category": "Tempat Makan / Kegiatan",
      "nearLocation": "Dekat dengan lokasi itinerary",
      "description": "Alasan direkomendasikan",
      "estimatedCost": 75000
    }
  ]
}
`

    const response = await callGeminiWithFallback(prompt)
    const result = parseGeminiJson(response.text || '')

    if (!Array.isArray(result.places)) {
      return res.status(502).json({
        success: false,
        message: 'AI tidak mengembalikan rekomendasi tempat yang valid.',
      })
    }

    return res.json({
      success: true,
      places: result.places.slice(0, 8),
    })
  } catch (error) {
    console.error('Gagal mendapatkan rekomendasi tempat:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal mendapatkan rekomendasi tempat makan atau kegiatan.',
    })
  }
})

// UC-021: Melihat Alternatif Rencana Perjalanan
// [FITUR PREMIUM 5 / UC-021] Membuat alternatif variasi tema/urutan itinerary
// Dipanggil dari tombol "Alternatif Itinerary" di src/views/ItineraryView.vue
router.post('/alternatives', async (req, res) => {
  try {
    const { itinerary, preferences, destination } = req.body || {}
    const sourceDays = Array.isArray(itinerary) ? itinerary : itinerary?.days

    if (!Array.isArray(sourceDays) || sourceDays.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Itinerary wajib tersedia untuk membuat alternatif rencana perjalanan.',
      })
    }

    if (typeof destination !== 'string' || !destination.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Destinasi perjalanan tidak valid.',
      })
    }

    const prompt = `
Kamu adalah AI perencana perjalanan TripMate.
TUGAS: Buat 1 alternatif rencana perjalanan dengan gaya/rute berbeda dari itinerary saat ini untuk destinasi ${destination.trim()}.
PREFERENSI: ${typeof preferences === 'string' && preferences.trim() ? preferences.trim() : 'Bervariasi dan berkesan'}
ITINERARY SAAT INI:
${JSON.stringify(sourceDays, null, 2)}

ATURAN:
1. Pertahankan jumlah hari (${sourceDays.length} hari), tanggal, dan nomor hari.
2. Berikan aktivitas dan urutan yang berbeda sebagai alternatif menarik.
3. Balas hanya dengan JSON valid tanpa Markdown.

FORMAT:
{
  "theme": "Tema alternatif (mis. Santai & Kuliner / Eksplorasi Budaya)",
  "days": [
    {
      "day": 1,
      "date": "",
      "title": "",
      "description": "",
      "activities": [
        { "time": "09:00", "name": "", "location": "", "description": "", "estimatedCost": null }
      ]
    }
  ]
}
`

    const response = await callGeminiWithFallback(prompt)
    const result = parseGeminiJson(response.text || '')

    if (!Array.isArray(result.days) || result.days.length !== sourceDays.length) {
      return res.status(502).json({
        success: false,
        message: 'AI menghasilkan alternatif itinerary yang tidak sesuai. Silakan coba lagi.',
      })
    }

    return res.json({
      success: true,
      theme: String(result.theme || 'Alternatif Rencana Perjalanan'),
      itinerary: { days: mapNormalizedDays(result.days) },
    })
  } catch (error) {
    console.error('Gagal membuat alternatif itinerary:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal membuat alternatif rencana perjalanan.',
    })
  }
})

module.exports = router
