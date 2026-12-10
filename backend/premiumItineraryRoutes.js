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
const {
  TRIPMATE_SYSTEM_INSTRUCTION,
  validateDestinationInput,
  validateOptionalPreferenceInput,
  sanitizeItineraryDaysForAi,
  wrapUserData,
  extractAiRejection,
} = require('./aiGuardrails')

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

// Helper untuk memanggil Gemini dengan fallback model + System Instruction ketat + JSON mode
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
      return await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: TRIPMATE_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
        },
      })
    } catch (error) {
      lastError = error
    }
  }

  throw lastError || new Error('AI gagal menghasilkan respons.')
}

function handleAiRouteError(res, error, fallbackMessage) {
  const status = Number(error?.status || error?.code)
  console.error(`${fallbackMessage}:`, status || '', error?.message || error)

  if ([429, 500, 502, 503, 504].includes(status)) {
    return res.status(503).json({
      success: false,
      message:
        'Layanan AI sedang sibuk atau sementara tidak tersedia. Tunggu sebentar, lalu coba lagi.',
    })
  }

  return res.status(500).json({
    success: false,
    message: fallbackMessage,
  })
}

function mapNormalizedDays(days) {
  return days.map((day, index) => ({
    day: Number(day.day) || index + 1,
    date: typeof day.date === 'string' ? day.date.slice(0, 20) : '',
    title: String(day.title || `Hari ${index + 1}`).slice(0, 150),
    description: String(day.description || '').slice(0, 400),
    activities: (Array.isArray(day.activities) ? day.activities : []).slice(0, 25).map((activity) => {
      const cost =
        activity.estimatedCost !== null &&
        activity.estimatedCost !== undefined &&
        activity.estimatedCost !== ''
          ? Number(activity.estimatedCost)
          : null

      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        time: /^\d{2}:\d{2}$/.test(String(activity.time || '')) ? activity.time : '09:00',
        name: String(activity.name || 'Aktivitas').slice(0, 150),
        location: String(activity.location || '').slice(0, 150),
        description: String(activity.description || '').slice(0, 350),
        estimatedCost: cost !== null && Number.isFinite(cost) ? Math.max(0, cost) : null,
      }
    }),
  }))
}

function normalizeRecommendationItems(rawList, type = 'activity') {
  if (!Array.isArray(rawList)) return []
  return rawList
    .slice(0, 8)
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const name = String(item.name || '').trim().slice(0, 150)
      if (!name) return null
      const rawCost = item.estimatedCost
      const parsedCost =
        rawCost !== null && rawCost !== undefined && rawCost !== '' ? Number(rawCost) : null
      const estimatedCost =
        parsedCost !== null && Number.isFinite(parsedCost) ? Math.max(0, parsedCost) : null

      if (type === 'place') {
        return {
          name,
          category: String(item.category || 'Tempat Makan / Kegiatan').trim().slice(0, 60),
          nearLocation: String(item.nearLocation || '').trim().slice(0, 150),
          description: String(item.description || '').trim().slice(0, 350),
          estimatedCost,
        }
      }

      return {
        name,
        location: String(item.location || '').trim().slice(0, 150),
        bestTime: String(item.bestTime || 'Fleksibel').trim().slice(0, 60),
        description: String(item.description || '').trim().slice(0, 350),
        estimatedCost,
      }
    })
    .filter(Boolean)
}

// [FITUR PREMIUM 1 / UC-020] Penyesuaian itinerary sesuai target budget pengguna
// Dipanggil dari tombol "Sesuaikan Budget" di src/views/ItineraryView.vue
router.post('/adjust-budget', async (req, res) => {
  try {
    const { itinerary, targetBudget, destination } = req.body || {}
    const sourceDays = Array.isArray(itinerary) ? itinerary : itinerary?.days

    const itinCheck = sanitizeItineraryDaysForAi(sourceDays, 30)
    if (!itinCheck.ok) {
      return res.status(400).json({
        success: false,
        message: itinCheck.message || 'Itinerary yang akan disesuaikan wajib diisi.',
      })
    }

    const budget = Number(targetBudget)
    if (!Number.isFinite(budget) || budget <= 0 || budget > 10000000000) {
      return res.status(400).json({
        success: false,
        message: 'Target budget harus berupa angka lebih dari 0.',
      })
    }

    const destCheck = validateDestinationInput(destination)
    if (!destCheck.ok) {
      return res.status(400).json({
        success: false,
        message: destCheck.message,
      })
    }

    const userDataBlock = wrapUserData({
      destination: destCheck.value,
      targetBudgetIdr: budget,
      currentItineraryDays: itinCheck.days,
    })

    const prompt = `
TUGAS: Sesuaikan itinerary perjalanan pengguna agar lebih sesuai dengan target budget yang diberikan.

${userDataBlock}

ATURAN:
1. Gunakan bahasa Indonesia yang natural.
2. Pertahankan jumlah hari perjalanan (${itinCheck.days.length} hari), tanggal, dan nomor hari.
3. Sesuaikan aktivitas, lokasi, dan perkiraan biaya agar lebih sesuai dengan target budget.
4. Prioritaskan alternatif yang lebih hemat jika diperlukan.
5. Jangan menghilangkan aktivitas penting tanpa alasan.
6. Jangan mengarang harga pasti. Berikan estimasi biaya realistis.
7. Jika target budget tidak realistis, jelaskan keterbatasannya melalui deskripsi itinerary.
8. Jangan mengubah struktur JSON. Setiap aktivitas wajib memiliki time, name, location, description, dan estimatedCost.
9. Balas hanya dengan JSON valid tanpa Markdown.

FORMAT:
{
  "days": [
    {
      "day": 1,
      "date": "",
      "title": "",
      "description": "",
      "activities": [
        { "time": "09:00", "name": "", "location": "", "description": "", "estimatedCost": 0 }
      ]
    }
  ]
}
`

    const response = await callGeminiWithFallback(prompt)
    const result = parseGeminiJson(response.text || '')

    const rejection = extractAiRejection(result)
    if (rejection) {
      return res.status(400).json({ success: false, message: rejection })
    }

    if (!Array.isArray(result.days) || result.days.length !== itinCheck.days.length) {
      return res.status(502).json({
        success: false,
        message: 'AI menghasilkan itinerary yang tidak sesuai. Silakan coba lagi.',
      })
    }

    return res.json({
      success: true,
      message: 'Itinerary berhasil disesuaikan berdasarkan budget.',
      itinerary: { days: mapNormalizedDays(result.days) },
      targetBudget: budget,
    })
  } catch (error) {
    return handleAiRouteError(res, error, 'Gagal menyesuaikan itinerary berdasarkan budget.')
  }
})

// [FITUR PREMIUM 2 / UC-017] Personalisasi itinerary berdasarkan preferensi spesifik
// Dipanggil dari tombol "Personalisasi" di src/views/ItineraryView.vue
router.post('/personalize', async (req, res) => {
  try {
    const { itinerary, specificPreferences, destination } = req.body || {}
    const sourceDays = Array.isArray(itinerary) ? itinerary : itinerary?.days

    const itinCheck = sanitizeItineraryDaysForAi(sourceDays, 30)
    if (!itinCheck.ok) {
      return res.status(400).json({
        success: false,
        message: itinCheck.message || 'Itinerary yang akan dipersonalisasi wajib diisi.',
      })
    }

    const prefCheck = validateOptionalPreferenceInput(specificPreferences, {
      fieldName: 'Preferensi spesifik',
      maxLength: 300,
      required: true,
    })
    if (!prefCheck.ok) {
      return res.status(400).json({
        success: false,
        message: prefCheck.message,
      })
    }

    const destCheck = validateDestinationInput(destination)
    if (!destCheck.ok) {
      return res.status(400).json({
        success: false,
        message: destCheck.message,
      })
    }

    const userDataBlock = wrapUserData({
      destination: destCheck.value,
      specificPreferences: prefCheck.value,
      currentItineraryDays: itinCheck.days,
    })

    const prompt = `
TUGAS: Personalisasi itinerary berikut agar lebih sesuai dengan preferensi spesifik pengguna.

${userDataBlock}

ATURAN:
1. Gunakan bahasa Indonesia yang natural.
2. Pertahankan jumlah hari (${itinCheck.days.length} hari), tanggal, dan nomor hari.
3. Sesuaikan aktivitas agar mencerminkan preferensi spesifik perjalanan pengguna.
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

    const rejection = extractAiRejection(result)
    if (rejection) {
      return res.status(400).json({ success: false, message: rejection })
    }

    if (!Array.isArray(result.days) || result.days.length !== itinCheck.days.length) {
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
    return handleAiRouteError(res, error, 'Gagal mempersonalisasi itinerary.')
  }
})

// [FITUR PREMIUM 3 / UC-018] Rekomendasi aktivitas tambahan sesuai destinasi
// Dipanggil dari tombol "Rekomendasi Aktivitas" di src/views/ItineraryView.vue
router.post('/recommend-activities', async (req, res) => {
  try {
    const { itinerary, preferences, destination } = req.body || {}
    const sourceDays = Array.isArray(itinerary) ? itinerary : itinerary?.days

    const itinCheck = sanitizeItineraryDaysForAi(sourceDays, 30)
    if (!itinCheck.ok) {
      return res.status(400).json({
        success: false,
        message: itinCheck.message || 'Itinerary wajib tersedia untuk mendapatkan rekomendasi aktivitas.',
      })
    }

    const destCheck = validateDestinationInput(destination)
    if (!destCheck.ok) {
      return res.status(400).json({
        success: false,
        message: destCheck.message,
      })
    }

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

    const userDataBlock = wrapUserData({
      destination: destCheck.value,
      preferences: prefCheck.value || 'Wisata dan pengalaman lokal',
      currentItineraryDays: itinCheck.days,
    })

    const prompt = `
TUGAS: Berikan 5 rekomendasi aktivitas wisata tambahan yang menarik dan relevan berdasarkan data perjalanan berikut.

${userDataBlock}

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

    const rejection = extractAiRejection(result)
    if (rejection) {
      return res.status(400).json({ success: false, message: rejection })
    }

    const recommendations = normalizeRecommendationItems(result.recommendations, 'activity')

    if (recommendations.length === 0) {
      return res.status(502).json({
        success: false,
        message: 'AI tidak mengembalikan rekomendasi aktivitas yang valid.',
      })
    }

    return res.json({
      success: true,
      recommendations,
    })
  } catch (error) {
    return handleAiRouteError(res, error, 'Gagal mendapatkan rekomendasi aktivitas.')
  }
})

// [FITUR PREMIUM 4 / UC-019] Rekomendasi tempat makan & kegiatan sekitar
// Dipanggil dari tombol "Rekomendasi Tempat Makan/Kegiatan" di src/views/ItineraryView.vue
router.post('/recommend-places', async (req, res) => {
  try {
    const { itinerary, preferences, destination } = req.body || {}
    const sourceDays = Array.isArray(itinerary) ? itinerary : itinerary?.days

    const itinCheck = sanitizeItineraryDaysForAi(sourceDays, 30)
    if (!itinCheck.ok) {
      return res.status(400).json({
        success: false,
        message:
          itinCheck.message ||
          'Itinerary wajib tersedia untuk mendapatkan rekomendasi tempat makan/kegiatan.',
      })
    }

    const destCheck = validateDestinationInput(destination)
    if (!destCheck.ok) {
      return res.status(400).json({
        success: false,
        message: destCheck.message,
      })
    }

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

    const userDataBlock = wrapUserData({
      destination: destCheck.value,
      preferences: prefCheck.value || 'Kuliner lokal dan kegiatan santai',
      currentItineraryDays: itinCheck.days,
    })

    const prompt = `
TUGAS: Berikan 5 rekomendasi tempat makan atau kegiatan menarik di sekitar lokasi-lokasi pada itinerary pengguna.

${userDataBlock}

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

    const rejection = extractAiRejection(result)
    if (rejection) {
      return res.status(400).json({ success: false, message: rejection })
    }

    const places = normalizeRecommendationItems(result.places, 'place')

    if (places.length === 0) {
      return res.status(502).json({
        success: false,
        message: 'AI tidak mengembalikan rekomendasi tempat yang valid.',
      })
    }

    return res.json({
      success: true,
      places,
    })
  } catch (error) {
    return handleAiRouteError(res, error, 'Gagal mendapatkan rekomendasi tempat makan atau kegiatan.')
  }
})

// [FITUR PREMIUM 5 / UC-021] Membuat alternatif variasi tema/urutan itinerary
// Dipanggil dari tombol "Alternatif Itinerary" di src/views/ItineraryView.vue
router.post('/alternatives', async (req, res) => {
  try {
    const { itinerary, preferences, destination } = req.body || {}
    const sourceDays = Array.isArray(itinerary) ? itinerary : itinerary?.days

    const itinCheck = sanitizeItineraryDaysForAi(sourceDays, 30)
    if (!itinCheck.ok) {
      return res.status(400).json({
        success: false,
        message:
          itinCheck.message ||
          'Itinerary wajib tersedia untuk membuat alternatif rencana perjalanan.',
      })
    }

    const destCheck = validateDestinationInput(destination)
    if (!destCheck.ok) {
      return res.status(400).json({
        success: false,
        message: destCheck.message,
      })
    }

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

    const userDataBlock = wrapUserData({
      destination: destCheck.value,
      preferences: prefCheck.value || 'Bervariasi dan berkesan',
      currentItineraryDays: itinCheck.days,
    })

    const prompt = `
TUGAS: Buat 1 alternatif rencana perjalanan dengan gaya/rute berbeda dari itinerary saat ini untuk destinasi pengguna.

${userDataBlock}

ATURAN:
1. Pertahankan jumlah hari (${itinCheck.days.length} hari), tanggal, dan nomor hari.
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

    const rejection = extractAiRejection(result)
    if (rejection) {
      return res.status(400).json({ success: false, message: rejection })
    }

    if (!Array.isArray(result.days) || result.days.length !== itinCheck.days.length) {
      return res.status(502).json({
        success: false,
        message: 'AI menghasilkan alternatif itinerary yang tidak sesuai. Silakan coba lagi.',
      })
    }

    return res.json({
      success: true,
      theme: String(result.theme || 'Alternatif Rencana Perjalanan').slice(0, 120),
      itinerary: { days: mapNormalizedDays(result.days) },
    })
  } catch (error) {
    return handleAiRouteError(res, error, 'Gagal membuat alternatif rencana perjalanan.')
  }
})

module.exports = router
