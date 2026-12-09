/*
 * ============================================================================
 * FILE: backend/premiumRoutes.js (Route API Paket & Langganan — /api/premium)
 * FUNGSI: Menyediakan daftar paket langganan (tabel paket_premium), konfigurasi
 *         client key Midtrans Sandbox, cek status Premium user, membuat transaksi
 *         pembelian paket (/transactions), dan sinkronisasi status pembayaran (/sync).
 * ============================================================================
 */
const express = require('express')
const db = require('./database')
const { verifyToken } = require('./authMiddleware')
const { snap, coreApi } = require('./midtrans')

const router = express.Router()

// GET /api/premium/config
// Mengembalikan konfigurasi publik Midtrans Snap untuk frontend
router.get('/config', (req, res) => {
  return res.json({
    success: true,
    clientKey: process.env.MIDTRANS_CLIENT_KEY || '',
    isProduction: process.env.MIDTRANS_IS_PRODUCTION === 'true',
  })
})

// GET /api/premium/status
// Memeriksa status langganan Premium pengguna yang sedang login
router.get('/status', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id

    const [activeSubs] = await db.execute(
      `SELECT id_langganan, id_transaksi, tanggal_mulai, tanggal_berakhir, status
       FROM langganan_premium
       WHERE id_pengguna = ?
         AND status = 'aktif'
         AND tanggal_mulai <= NOW()
         AND tanggal_berakhir > NOW()
       ORDER BY tanggal_berakhir DESC
       LIMIT 1`,
      [userId],
    )

    const isPremium = activeSubs.length > 0

    await db.execute(
      `UPDATE langganan_premium
       SET status = 'expired'
       WHERE id_pengguna = ?
         AND status = 'aktif'
         AND tanggal_berakhir <= NOW()`,
      [userId],
    )

    await db.execute(
      `UPDATE pengguna
       SET status_premium = ?
       WHERE id_pengguna = ?`,
      [isPremium ? 1 : 0, userId],
    )

    return res.json({
      success: true,
      isPremium,
      subscription: isPremium ? activeSubs[0] : null,
    })
  } catch (error) {
    console.error('Gagal memeriksa status Premium:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal memeriksa status Premium.',
    })
  }
})

// GET /api/premium/packages
// Menampilkan paket Premium yang aktif
router.get('/packages', async (req, res) => {
  try {
    const [packages] = await db.execute(
      `SELECT id_paket, nama_paket, durasi_hari, harga
       FROM paket_premium
       WHERE status_aktif = 1
       ORDER BY durasi_hari ASC`,
    )

    return res.json({
      success: true,
      data: packages,
    })
  } catch (error) {
    console.error('Gagal mengambil paket Premium:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil paket Premium.',
    })
  }
})

// POST /api/premium/transactions
// Membuat transaksi database dan transaksi pembayaran Midtrans
router.post('/transactions', verifyToken, async (req, res) => {
  let connection
  let transactionStarted = false
  let kodeTransaksi = null
  let databaseTransactionCreated = false
  let paymentCreated = false

  try {
    const userId = req.user.id
    const { id_paket } = req.body || {}

    if (!id_paket) {
      return res.status(400).json({
        success: false,
        message: 'Paket Premium harus dipilih.',
      })
    }

    // Validasi ID paket
    const packageId = Number(id_paket)

    if (!Number.isInteger(packageId) || packageId <= 0) {
      return res.status(400).json({
        success: false,
        message: 'ID paket Premium tidak valid.',
      })
    }

    // Ambil paket Premium yang aktif
    const [packages] = await db.execute(
      `SELECT id_paket, nama_paket, durasi_hari, harga
       FROM paket_premium
       WHERE id_paket = ? AND status_aktif = 1`,
      [packageId],
    )

    if (packages.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Paket Premium tidak ditemukan.',
      })
    }

    const selectedPackage = packages[0]
    const jumlah = Number(selectedPackage.harga)

    if (!Number.isFinite(jumlah) || jumlah <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Harga paket Premium tidak valid.',
      })
    }

    // Buat kode transaksi unik
    kodeTransaksi = 'TM-' + Date.now() + '-' + userId

    connection = await db.getConnection()

    await connection.beginTransaction()
    transactionStarted = true

    // Simpan transaksi ke database dengan status pending
    const [result] = await connection.execute(
      `INSERT INTO transaksi_premium
       (
         id_pengguna,
         id_paket,
         kode_transaksi,
         jumlah,
         status_pembayaran
       )
       VALUES (?, ?, ?, ?, 'pending')`,
      [userId, selectedPackage.id_paket, kodeTransaksi, jumlah],
    )

    await connection.commit()
    transactionStarted = false
    databaseTransactionCreated = true

    // Buat transaksi pembayaran Snap Midtrans
    const snapResponse = await snap.createTransaction({
      transaction_details: {
        order_id: kodeTransaksi,
        gross_amount: jumlah,
      },
      item_details: [
        {
          id: String(selectedPackage.id_paket),
          price: jumlah,
          quantity: 1,
          name: `TripMate Premium ${selectedPackage.nama_paket}`,
        },
      ],
    })

    paymentCreated = true

    return res.status(201).json({
      success: true,
      message: 'Transaksi Premium berhasil dibuat.',
      data: {
        id_transaksi: result.insertId,
        kode_transaksi: kodeTransaksi,
        nama_paket: selectedPackage.nama_paket,
        durasi_hari: selectedPackage.durasi_hari,
        jumlah,
        status_pembayaran: 'pending',
        snap_token: snapResponse.token,
        redirect_url: snapResponse.redirect_url,
      },
    })
  } catch (error) {
    if (connection && transactionStarted) {
      await connection.rollback()
      transactionStarted = false
    }

    // Jika transaksi database sudah dibuat tetapi Midtrans gagal,
    // tandai transaksi sebagai failed
    if (databaseTransactionCreated && !paymentCreated && kodeTransaksi) {
      try {
        await db.execute(
          `UPDATE transaksi_premium
           SET status_pembayaran = 'failed'
           WHERE kode_transaksi = ?
             AND status_pembayaran = 'pending'`,
          [kodeTransaksi],
        )
      } catch (updateError) {
        console.error(
          'Gagal memperbarui status transaksi setelah Midtrans gagal:',
          updateError.message,
        )
      }
    }

    console.error('Gagal membuat transaksi Premium:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Gagal membuat transaksi Premium.',
    })
  } finally {
    if (connection) {
      connection.release()
    }
  }
})

// POST /api/premium/transactions/:kodeTransaksi/sync
// Memverifikasi status transaksi langsung ke Midtrans dan mengaktifkan Premium jika sudah lunas
router.post('/transactions/:kodeTransaksi/sync', verifyToken, async (req, res) => {
  let connection
  let transactionStarted = false

  try {
    const userId = req.user.id
    const kodeTransaksi = String(req.params.kodeTransaksi || '').trim()

    if (!kodeTransaksi) {
      return res.status(400).json({
        success: false,
        message: 'Kode transaksi tidak valid.',
      })
    }

    const midtransStatus = await coreApi.transaction.status(kodeTransaksi)
    const transactionStatus = midtransStatus.transaction_status
    const fraudStatus = midtransStatus.fraud_status
    const paymentType = midtransStatus.payment_type
    const grossAmount = midtransStatus.gross_amount

    let statusPembayaran = transactionStatus
    if (transactionStatus === 'capture') {
      statusPembayaran = fraudStatus === 'accept' ? 'paid' : 'pending'
    } else if (transactionStatus === 'settlement') {
      statusPembayaran = 'paid'
    } else if (transactionStatus === 'pending') {
      statusPembayaran = 'pending'
    } else if (['deny', 'cancel', 'expire'].includes(transactionStatus)) {
      statusPembayaran = 'failed'
    }

    connection = await db.getConnection()
    await connection.beginTransaction()
    transactionStarted = true

    const [transactions] = await connection.execute(
      `SELECT id_transaksi, id_pengguna, id_paket, jumlah, status_pembayaran
       FROM transaksi_premium
       WHERE kode_transaksi = ? AND id_pengguna = ?
       FOR UPDATE`,
      [kodeTransaksi, userId],
    )

    if (transactions.length === 0) {
      await connection.rollback()
      transactionStarted = false
      return res.status(404).json({
        success: false,
        message: 'Transaksi tidak ditemukan.',
      })
    }

    const transaksi = transactions[0]

    if (statusPembayaran === 'paid') {
      const nominalDatabase = Number(transaksi.jumlah)
      const nominalMidtrans = Number(grossAmount)
      if (!Number.isFinite(nominalMidtrans) || nominalDatabase !== nominalMidtrans) {
        await connection.rollback()
        transactionStarted = false
        return res.status(400).json({
          success: false,
          message: 'Nominal pembayaran tidak sesuai.',
        })
      }
    }

    if (transaksi.status_pembayaran !== 'paid') {
      await connection.execute(
        `UPDATE transaksi_premium
         SET status_pembayaran = ?,
             metode_pembayaran = ?,
             tanggal_transaksi = CASE
               WHEN ? = 'paid' AND tanggal_transaksi IS NULL THEN NOW()
               ELSE tanggal_transaksi
             END
         WHERE id_transaksi = ?`,
        [statusPembayaran, paymentType || null, statusPembayaran, transaksi.id_transaksi],
      )
    }

    if (statusPembayaran === 'paid') {
      const [existingSubs] = await connection.execute(
        `SELECT id_langganan FROM langganan_premium WHERE id_transaksi = ? LIMIT 1`,
        [transaksi.id_transaksi],
      )

      if (existingSubs.length === 0) {
        const [packages] = await connection.execute(
          `SELECT durasi_hari FROM paket_premium WHERE id_paket = ? LIMIT 1`,
          [transaksi.id_paket],
        )
        const durasiHari = Number(packages[0]?.durasi_hari || 30)

        const [activeSubs] = await connection.execute(
          `SELECT tanggal_berakhir
           FROM langganan_premium
           WHERE id_pengguna = ? AND status = 'aktif' AND tanggal_berakhir > NOW()
           ORDER BY tanggal_berakhir DESC
           LIMIT 1
           FOR UPDATE`,
          [userId],
        )

        const mulai = activeSubs.length > 0 ? new Date(activeSubs[0].tanggal_berakhir) : new Date()
        const berakhir = new Date(mulai)
        berakhir.setDate(berakhir.getDate() + durasiHari)

        await connection.execute(
          `INSERT INTO langganan_premium
           (id_pengguna, id_transaksi, tanggal_mulai, tanggal_berakhir, status)
           VALUES (?, ?, ?, ?, 'aktif')`,
          [userId, transaksi.id_transaksi, mulai, berakhir],
        )
      }

      await connection.execute(
        `UPDATE pengguna SET status_premium = 1 WHERE id_pengguna = ?`,
        [userId],
      )
    }

    await connection.commit()
    transactionStarted = false

    return res.json({
      success: true,
      status_pembayaran: statusPembayaran,
      isPremium: statusPembayaran === 'paid',
    })
  } catch (error) {
    if (connection && transactionStarted) {
      await connection.rollback()
    }
    console.error('Gagal menyinkronkan transaksi Premium:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal memverifikasi status pembayaran.',
    })
  } finally {
    if (connection) connection.release()
  }
})

module.exports = router
