/*
 * ============================================================================
 * FILE: backend/bookingRoutes.js (Route API Pemesanan Tiket — /api/booking)
 * FUNGSI: Menyimpan pemesanan tiket ke tabel penerbangan, pemesanan, dan
 *         penumpang, membuat token pembayaran Midtrans Sandbox, melanjutkan
 *         pembayaran pending (/resume-payment), sinkronisasi status (/sync-payment),
 *         serta memicu email e-konfirmasi saat lunas.
 * ============================================================================
 */
const express = require('express')
const router = express.Router()
const db = require('./database')
const { verifyToken } = require('./authMiddleware')
const { snap, coreApi } = require('./midtrans')
const {
  rememberBookingContact,
  sendBookingConfirmationEmailById,
} = require('./emailService')

function convertDurationToMinutes(duration) {
  if (duration === null || duration === undefined) return 0
  if (typeof duration === 'number') return Number.isFinite(duration) ? Math.max(0, duration) : 0

  const text = String(duration).toLowerCase().trim()
  if (!text || text === '-') return 0

  if (/^\d+$/.test(text)) return Number(text)

  const hours = text.match(/(\d+)\s*(?:jam|j|hours?|h)\b/)
  const minutes = text.match(/(\d+)\s*(?:menit|minutes?|m)\b/)

  if (hours || minutes) {
    return Number(hours?.[1] || 0) * 60 + Number(minutes?.[1] || 0)
  }

  const timeFormat = text.match(/^(\d+):(\d+)$/)

  if (timeFormat) {
    return Number(timeFormat[1]) * 60 + Number(timeFormat[2])
  }

  throw new Error(`Format durasi tidak dikenali: ${duration}`)
}

// Simpan satu data penerbangan ke tabel penerbangan
async function saveFlight(connection, flight) {
  if (!flight) return null

  const departureDateTime = `${flight.departureDate} ${flight.departure}:00`
  const arrivalDate = flight.arrivalDate || flight.departureDate
  const arrivalDateTime = `${arrivalDate} ${flight.arrival}:00`

  const [flightResult] = await connection.execute(
    `INSERT INTO penerbangan (
      maskapai,
      kode_penerbangan,
      bandara_keberangkatan,
      bandara_kedatangan,
      waktu_keberangkatan,
      waktu_kedatangan,
      durasi,
      harga,
      kode_mata_uang,
      sumber_data
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      flight.airline,
      flight.code,
      flight.origin,
      flight.destination,
      departureDateTime,
      arrivalDateTime,
      convertDurationToMinutes(flight.duration),
      Number(flight.price || 0),
      flight.originalCurrency || 'IDR',
      flight.sumber_data || 'Simulasi',
    ],
  )

  return flightResult.insertId
}

router.post('/', verifyToken, async (req, res) => {
  let connection
  let transactionStarted = false

  try {
    connection = await db.getConnection()

    const { tripId, contact, passengerNames, flight } = req.body
    const userId = req.user.id

    const selectedTripId =
      tripId === null || tripId === undefined || tripId === '' ? null : Number(tripId)

    if (
      (selectedTripId !== null && (!Number.isInteger(selectedTripId) || selectedTripId <= 0)) ||
      !contact ||
      !flight ||
      !Array.isArray(passengerNames)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Data pemesanan tidak lengkap.',
      })
    }

    if (
      !contact.fullName?.trim() ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(contact.email || '').trim()) ||
      !/^[0-9+\-\s()]{8,20}$/.test(String(contact.phone || '').trim())
    ) {
      return res.status(400).json({
        success: false,
        message: 'Data kontak (nama, email, dan nomor telepon) tidak valid.',
      })
    }

    if (passengerNames.length < 1 || passengerNames.some((name) => !String(name).trim())) {
      return res.status(400).json({
        success: false,
        message: 'Nama seluruh penumpang wajib diisi.',
      })
    }

    // Penerbangan pulang bersifat opsional
    const returnFlight = flight.returnFlight || null

    // Hitung dan validasi total harga penerbangan di backend
    let bookingStatus = 'Simulasi'
    let verifiedTotalPrice =
      (Number(flight.price || 0) + Number(returnFlight?.price || 0)) * passengerNames.length

    if (!Number.isFinite(verifiedTotalPrice) || verifiedTotalPrice <= 0) {
      verifiedTotalPrice = Number(flight.totalPrice || 0)
    }

    if (!Number.isFinite(verifiedTotalPrice) || verifiedTotalPrice <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Total harga penerbangan tidak valid.',
      })
    }

    const useMidtransSandbox = Boolean(
      process.env.MIDTRANS_SERVER_KEY && String(process.env.MIDTRANS_SERVER_KEY).trim(),
    )

    if (useMidtransSandbox) {
      bookingStatus = 'Pending'
    }

    await connection.beginTransaction()
    transactionStarted = true

    // Pastikan perjalanan milik user
    if (selectedTripId !== null) {
      const [trips] = await connection.execute(
        `SELECT id_perjalanan
         FROM perjalanan
         WHERE id_perjalanan = ? AND id_pengguna = ?`,
        [selectedTripId, userId],
      )

      if (trips.length === 0) {
        await connection.rollback()
        transactionStarted = false

        return res.status(403).json({
          success: false,
          message: 'Perjalanan tidak ditemukan atau bukan milik Anda.',
        })
      }
    }

    // Cegah duplikasi pemesanan identik dalam 60 detik terakhir
    const [recentDupes] = await connection.execute(
      `SELECT pm.id_pemesanan
       FROM pemesanan pm
       JOIN penerbangan pn ON pm.id_penerbangan = pn.id_penerbangan
       WHERE pm.id_pengguna = ?
         AND pn.kode_penerbangan = ?
         AND pn.waktu_keberangkatan = ?
         AND pm.total_harga = ?
         AND pm.tanggal_dibuat >= DATE_SUB(NOW(), INTERVAL 60 SECOND)
       LIMIT 1`,
      [userId, flight.code, `${flight.departureDate} ${flight.departure}:00`, verifiedTotalPrice],
    )

    if (recentDupes.length > 0) {
      await connection.rollback()
      transactionStarted = false
      return res.status(409).json({
        success: false,
        message: 'Pemesanan yang sama baru saja dibuat. Periksa halaman Riwayat Pemesanan.',
      })
    }

    // Simpan penerbangan pergi
    const outboundFlightId = await saveFlight(connection, flight)

    // Simpan penerbangan pulang jika tersedia
    let returnFlightId = null

    if (returnFlight) {
      returnFlightId = await saveFlight(connection, returnFlight)
    }

    // Buat kode pemesanan
    const bookingCode = `TM-FLT-${Date.now().toString().slice(-8)}-${userId}`

    // Simpan pemesanan
    const [bookingResult] = await connection.execute(
      `INSERT INTO pemesanan (
        id_pengguna,
        id_perjalanan,
        id_penerbangan,
        id_penerbangan_pulang,
        kode_pemesanan,
        tanggal_pemesanan,
        status,
        total_harga
      ) VALUES (?, ?, ?, ?, ?, CURDATE(), ?, ?)`,
      [
        userId,
        selectedTripId,
        outboundFlightId,
        returnFlightId,
        bookingCode,
        bookingStatus,
        verifiedTotalPrice,
      ],
    )

    const bookingId = bookingResult.insertId

    // Simpan penumpang
    for (const passengerName of passengerNames) {
      await connection.execute(
        `INSERT INTO penumpang (
          id_pemesanan,
          nama_lengkap
        ) VALUES (?, ?)`,
        [bookingId, String(passengerName).trim()],
      )
    }

    await connection.commit()
    transactionStarted = false

    // Simpan email kontak form pemesanan untuk pengiriman e-konfirmasi setelah pembayaran lunas
    rememberBookingContact(bookingId, {
      email: contact.email,
      name: contact.fullName,
    })

    if (!useMidtransSandbox && bookingStatus === 'Simulasi') {
      sendBookingConfirmationEmailById(db, bookingId).catch(() => {})
    }

    // Jika menggunakan Midtrans Sandbox untuk pembayaran tiket, buat Snap token
    let snapToken = null
    let redirectUrl = null

    if (useMidtransSandbox && bookingStatus === 'Pending') {
      try {
        const grossAmount = Math.round(verifiedTotalPrice)
        const snapResponse = await snap.createTransaction({
          transaction_details: {
            order_id: bookingCode,
            gross_amount: grossAmount,
          },
          customer_details: {
            first_name: String(contact.fullName).trim().slice(0, 50),
            email: String(contact.email).trim(),
            phone: String(contact.phone).trim(),
          },
          item_details: [
            {
              id: String(flight.code || 'FLIGHT').slice(0, 50),
              price: grossAmount,
              quantity: 1,
              name: `Tiket ${flight.origin || ''} - ${flight.destination || ''} (${passengerNames.length} pax)`.slice(
                0,
                50,
              ),
            },
          ],
        })
        snapToken = snapResponse.token
        redirectUrl = snapResponse.redirect_url
      } catch (midtransErr) {
        await db.execute(
          `UPDATE pemesanan SET status = 'Gagal' WHERE id_pemesanan = ? AND status = 'Pending'`,
          [bookingId],
        )
        console.error('Midtrans booking Snap error:', midtransErr.message)
        return res.status(502).json({
          success: false,
          message:
            'Gagal memulai pembayaran Midtrans Sandbox. Periksa konfigurasi MIDTRANS_SERVER_KEY Sandbox di backend/.env.',
        })
      }
    }

    res.status(201).json({
      success: true,
      message: snapToken
        ? 'Pemesanan dibuat. Silakan selesaikan pembayaran Sandbox.'
        : 'Pemesanan berhasil disimpan.',
      data: {
        id_pemesanan: bookingId,
        kode_pemesanan: bookingCode,
        status: bookingStatus,
        total_harga: verifiedTotalPrice,
        payment_required: Boolean(snapToken),
        snap_token: snapToken,
        redirect_url: redirectUrl,
        id_penerbangan: outboundFlightId,
        id_penerbangan_pulang: returnFlightId,
        id_perjalanan: selectedTripId,
      },
    })
  } catch (error) {
    if (connection && transactionStarted) {
      await connection.rollback()
      transactionStarted = false
    }

    console.error('Booking error:', error)

    const status = error.statusCode || 500
    res.status(status).json({
      success: false,
      message: error.statusCode ? error.message : 'Pemesanan gagal disimpan ke database.',
    })
  } finally {
    if (connection) {
      connection.release()
    }
  }
})

// POST /api/booking/:kodePemesanan/sync-payment
// Memverifikasi status pembayaran tiket langsung ke Midtrans Sandbox
router.post('/:kodePemesanan/sync-payment', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id
    const kodePemesanan = String(req.params.kodePemesanan || '').trim()

    if (!kodePemesanan) {
      return res.status(400).json({
        success: false,
        message: 'Kode pemesanan tidak valid.',
      })
    }

    const [rows] = await db.execute(
      `SELECT id_pemesanan, total_harga, status
       FROM pemesanan
       WHERE kode_pemesanan = ? AND id_pengguna = ?
       LIMIT 1`,
      [kodePemesanan, userId],
    )

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Data pemesanan tidak ditemukan.',
      })
    }

    const booking = rows[0]
    const midtransStatus = await coreApi.transaction.status(kodePemesanan)
    const txStatus = midtransStatus.transaction_status
    const fraudStatus = midtransStatus.fraud_status
    const grossAmount = Number(midtransStatus.gross_amount)

    let nextStatus = booking.status
    if (txStatus === 'settlement' || (txStatus === 'capture' && fraudStatus === 'accept')) {
      if (Math.round(Number(booking.total_harga)) !== Math.round(grossAmount)) {
        return res.status(400).json({
          success: false,
          message: 'Nominal pembayaran tidak sesuai dengan total pemesanan.',
        })
      }
      nextStatus = 'Terkonfirmasi'
    } else if (txStatus === 'pending') {
      nextStatus = 'Pending'
    } else if (['deny', 'cancel', 'expire'].includes(txStatus)) {
      nextStatus = 'Gagal'
    }

    const finalStatus = booking.status === 'Terkonfirmasi' ? 'Terkonfirmasi' : nextStatus

    if (booking.status !== 'Terkonfirmasi') {
      await db.execute(
        `UPDATE pemesanan SET status = ? WHERE id_pemesanan = ?`,
        [nextStatus, booking.id_pemesanan],
      )
    }

    if (finalStatus === 'Terkonfirmasi') {
      sendBookingConfirmationEmailById(db, booking.id_pemesanan).catch(() => {})
    }

    return res.json({
      success: true,
      status: finalStatus,
      paid: finalStatus === 'Terkonfirmasi',
    })
  } catch (error) {
    console.error('Sync booking payment error:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal memverifikasi status pembayaran pemesanan.',
    })
  }
})

// POST /api/booking/:kodePemesanan/resume-payment
// Melanjutkan pembayaran Midtrans Sandbox untuk pemesanan yang masih Pending / terputus refresh
router.post('/:kodePemesanan/resume-payment', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id
    const kodePemesanan = String(req.params.kodePemesanan || '').trim()

    if (!kodePemesanan) {
      return res.status(400).json({
        success: false,
        message: 'Kode pemesanan tidak valid.',
      })
    }

    const [rows] = await db.execute(
      `SELECT
         pm.id_pemesanan,
         pm.kode_pemesanan,
         pm.total_harga,
         pm.status,
         pg.nama AS nama_pengguna,
         pg.email AS email_pengguna,
         pn.kode_penerbangan,
         pn.bandara_keberangkatan,
         pn.bandara_kedatangan
       FROM pemesanan pm
       JOIN pengguna pg ON pm.id_pengguna = pg.id_pengguna
       JOIN penerbangan pn ON pm.id_penerbangan = pn.id_penerbangan
       WHERE pm.kode_pemesanan = ? AND pm.id_pengguna = ?
       LIMIT 1`,
      [kodePemesanan, userId],
    )

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Data pemesanan tidak ditemukan.',
      })
    }

    const booking = rows[0]

    if (booking.status === 'Terkonfirmasi') {
      return res.json({
        success: true,
        alreadyPaid: true,
        status: 'Terkonfirmasi',
        kode_pemesanan: booking.kode_pemesanan,
        message: 'Pemesanan ini sudah lunas dan terkonfirmasi.',
      })
    }

    // Periksa terlebih dahulu ke Midtrans apakah transaksi sebelumnya sebenarnya sudah lunas
    try {
      const existingStatus = await coreApi.transaction.status(kodePemesanan)
      const txStatus = existingStatus.transaction_status
      const fraudStatus = existingStatus.fraud_status
      if (txStatus === 'settlement' || (txStatus === 'capture' && fraudStatus === 'accept')) {
        await db.execute(`UPDATE pemesanan SET status = 'Terkonfirmasi' WHERE id_pemesanan = ?`, [
          booking.id_pemesanan,
        ])
        sendBookingConfirmationEmailById(db, booking.id_pemesanan).catch(() => {})
        return res.json({
          success: true,
          alreadyPaid: true,
          status: 'Terkonfirmasi',
          kode_pemesanan: booking.kode_pemesanan,
          message: 'Pembayaran sebelumnya ternyata sudah berhasil! Status kini Terkonfirmasi.',
        })
      }
    } catch {
      // Abaikan 404 dari Midtrans jika transaksi belum pernah diselesaikan di Snap
    }

    const grossAmount = Math.round(Number(booking.total_harga || 0))
    if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Total harga pemesanan tidak valid.',
      })
    }

    // Buat order_id baru agar Midtrans tidak menolak duplikat order_id saat retry pembayaran
    const newOrderId = `TM-FLT-${Date.now().toString().slice(-8)}-${userId}`

    const snapResponse = await snap.createTransaction({
      transaction_details: {
        order_id: newOrderId,
        gross_amount: grossAmount,
      },
      customer_details: {
        first_name: String(booking.nama_pengguna || 'Traveler').slice(0, 50),
        email: String(booking.email_pengguna || 'user@tripmate.local'),
      },
      item_details: [
        {
          id: String(booking.kode_penerbangan || 'FLIGHT').slice(0, 50),
          price: grossAmount,
          quantity: 1,
          name: `Tiket ${booking.bandara_keberangkatan || ''} - ${booking.bandara_kedatangan || ''}`.slice(
            0,
            50,
          ),
        },
      ],
    })

    await db.execute(
      `UPDATE pemesanan SET kode_pemesanan = ?, status = 'Pending' WHERE id_pemesanan = ?`,
      [newOrderId, booking.id_pemesanan],
    )

    return res.json({
      success: true,
      alreadyPaid: false,
      kode_pemesanan: newOrderId,
      status: 'Pending',
      total_harga: grossAmount,
      snap_token: snapResponse.token,
      redirect_url: snapResponse.redirect_url,
    })
  } catch (error) {
    console.error('Resume booking payment error:', error.message)
    return res.status(502).json({
      success: false,
      message: 'Gagal melanjutkan pembayaran Midtrans Sandbox. Silakan coba lagi.',
    })
  }
})

module.exports = router
