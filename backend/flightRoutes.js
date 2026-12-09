/*
 * ============================================================================
 * FILE: backend/flightRoutes.js (Route API Cari Penerbangan — /api/flights)
 * FUNGSI: Endpoint POST /api/flights/search untuk memvalidasi input pencarian
 *         (asal, tujuan, tanggal, jumlah penumpang, kelas kabin) lalu memanggil
 *         flightService.js (SerpApi Google Flights).
 * ============================================================================
 */
const express = require('express')
const { verifyToken } = require('./authMiddleware')
const { createRateLimiter } = require('./rateLimitMiddleware')
const { searchFlights } = require('./flightService')

const router = express.Router()

const flightSearchLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message:
    'Terlalu banyak pencarian penerbangan dalam waktu singkat. Tunggu beberapa menit lalu coba lagi.',
})

// POST /api/flights/search
// Mencari penerbangan real-time melalui SerpApi Google Flights (outbound & opsional return)
router.post('/search', verifyToken, flightSearchLimiter, async (req, res) => {
  try {
    const { origin, destination, departureDate, returnDate, passengers, cabinClass } = req.body || {}

    if (!origin || !destination || !departureDate) {
      return res.status(400).json({
        success: false,
        message: 'Kota asal, kota tujuan, dan tanggal keberangkatan wajib diisi.',
      })
    }

    const datePattern = /^\d{4}-\d{2}-\d{2}$/
    if (!datePattern.test(departureDate) || (returnDate && !datePattern.test(returnDate))) {
      return res.status(400).json({
        success: false,
        message: 'Format tanggal harus YYYY-MM-DD.',
      })
    }

    const todayStr = new Date().toISOString().slice(0, 10)
    if (departureDate < todayStr) {
      return res.status(400).json({
        success: false,
        message: 'Tanggal keberangkatan tidak boleh di masa lalu.',
      })
    }

    if (returnDate && returnDate < departureDate) {
      return res.status(400).json({
        success: false,
        message: 'Tanggal pulang tidak boleh sebelum tanggal berangkat.',
      })
    }

    const parsedPassengers = Number(passengers ?? 1)
    if (!Number.isInteger(parsedPassengers) || parsedPassengers < 1 || parsedPassengers > 9) {
      return res.status(400).json({
        success: false,
        message: 'Jumlah penumpang harus antara 1 sampai 9 orang.',
      })
    }

    const outboundResult = await searchFlights({
      origin,
      destination,
      departureDate,
      passengers: parsedPassengers,
      cabinClass,
    })

    let returnFlights = []
    if (returnDate) {
      const returnResult = await searchFlights({
        origin: destination,
        destination: origin,
        departureDate: returnDate,
        passengers: parsedPassengers,
        cabinClass,
      })
      returnFlights = returnResult.flights
    }

    return res.json({
      success: true,
      source: outboundResult.provider,
      outboundFlights: outboundResult.flights,
      returnFlights,
    })
  } catch (error) {
    console.error('Flight search error:', error.message)
    const status = error.statusCode || 500
    return res.status(status).json({
      success: false,
      message: error.message || 'Gagal mencari penerbangan dari API penerbangan.',
    })
  }
})

module.exports = router
