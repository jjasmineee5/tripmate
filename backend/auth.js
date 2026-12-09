/*
 * ============================================================================
 * FILE: backend/auth.js (Route API Autentikasi & Profil — /api/auth)
 * FUNGSI: Menangani seluruh urusan akun pengguna:
 *         - POST /register/request-otp & /register : Daftar + verifikasi OTP email
 *         - POST /login                            : Masuk dengan email & password
 *         - POST /google                           : Masuk / Daftar dengan Google
 *         - POST /forgot-password/request-otp & /reset : Lupa kata sandi via OTP
 *         - GET  /me                               : Ambil profil & status Premium
 *         - PUT  /profile                          : Ubah nama & email profil
 *         - PUT  /password                         : Ubah kata sandi dari Profil
 * ============================================================================
 */
const express = require('express')
const crypto = require('crypto')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const { OAuth2Client } = require('google-auth-library')
const db = require('./database')
const { verifyToken } = require('./authMiddleware')
const { createRateLimiter } = require('./rateLimitMiddleware')
const {
  isEmailConfigured,
  sendRegisterOtpEmail,
  sendPasswordResetOtpEmail,
} = require('./emailService')

const router = express.Router()

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Terlalu banyak percobaan autentikasi. Tunggu beberapa menit lalu coba lagi.',
})

const otpRequestLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Terlalu banyak permintaan kode OTP. Tunggu beberapa menit lalu coba lagi.',
})

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const REGISTER_OTP_TTL_MS = 10 * 60 * 1000 // 10 menit
const RESET_OTP_TTL_MS = 15 * 60 * 1000 // 15 menit
const OTP_RESEND_COOLDOWN_MS = 60 * 1000 // 60 detik
const MAX_OTP_ATTEMPTS = 5
const otpStore = new Map()

function otpKey(purpose, email) {
  return `${purpose}:${email}`
}

function hashOtp(purpose, email, otp) {
  const secret = process.env.JWT_SECRET || 'tripmate-otp-salt'
  return crypto
    .createHmac('sha256', secret)
    .update(`${purpose}:${email}:${otp}`)
    .digest('hex')
}

// Membuat kode OTP acak 6 digit, menyimpannya dalam bentuk hash HMAC-SHA256 di memori,
// dan menerapkan cooldown 60 detik agar tidak bisa di-spam kirim ulang
function createOtpEntry(purpose, email, ttlMs) {
  const key = otpKey(purpose, email)
  const existing = otpStore.get(key)
  const now = Date.now()

  if (existing && now - existing.sentAt < OTP_RESEND_COOLDOWN_MS) {
    const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existing.sentAt)) / 1000)
    const err = new Error(`Tunggu ${waitSec} detik sebelum meminta kode verifikasi baru.`)
    err.statusCode = 429
    throw err
  }

  // Bersihkan entri kadaluarsa bila map membesar
  if (otpStore.size > 500) {
    for (const [k, v] of otpStore.entries()) {
      if (now > v.expiresAt) otpStore.delete(k)
    }
  }

  const otp = String(crypto.randomInt(100000, 1000000))
  otpStore.set(key, {
    hash: hashOtp(purpose, email, otp),
    sentAt: now,
    expiresAt: now + ttlMs,
    attempts: 0,
  })
  return otp
}

// Memeriksa kecocokan kode OTP 6 digit dari user, mengecek masa berlaku (TTL),
// serta membatasi maksimal 5 kali percobaan salah sebelum kode dihanguskan
function verifyOtpEntry(purpose, email, rawOtp) {
  const key = otpKey(purpose, email)
  const entry = otpStore.get(key)
  const otp = String(rawOtp || '').trim()

  if (!/^\d{6}$/.test(otp)) {
    return { ok: false, message: 'Kode verifikasi harus berupa 6 digit angka.' }
  }

  if (!entry) {
    return {
      ok: false,
      message: 'Kode verifikasi tidak ditemukan atau sudah kedaluwarsa. Minta kode baru.',
    }
  }

  if (Date.now() > entry.expiresAt) {
    otpStore.delete(key)
    return { ok: false, message: 'Kode verifikasi sudah kedaluwarsa. Silakan minta kode baru.' }
  }

  if (entry.attempts >= MAX_OTP_ATTEMPTS) {
    otpStore.delete(key)
    return {
      ok: false,
      message: 'Terlalu banyak percobaan kode yang salah. Silakan minta kode baru.',
    }
  }

  const candidateHash = hashOtp(purpose, email, otp)
  const matched = crypto.timingSafeEqual(
    Buffer.from(entry.hash, 'hex'),
    Buffer.from(candidateHash, 'hex'),
  )

  if (!matched) {
    entry.attempts += 1
    const remaining = MAX_OTP_ATTEMPTS - entry.attempts
    if (remaining <= 0) {
      otpStore.delete(key)
      return {
        ok: false,
        message: 'Kode verifikasi salah terlalu banyak kali. Silakan minta kode baru.',
      }
    }
    return {
      ok: false,
      message: `Kode verifikasi tidak cocok. Sisa percobaan: ${remaining} kali.`,
    }
  }

  otpStore.delete(key)
  return { ok: true }
}

// Mengecek tabel langganan_premium untuk memastikan status_premium user di tabel pengguna
// selalu sinkron (otomatis menandai 'expired' jika tanggal_berakhir sudah lewat)
async function syncUserPremiumStatus(userId) {
  const [activeSubs] = await db.execute(
    `SELECT id_langganan, tanggal_mulai, tanggal_berakhir
     FROM langganan_premium
     WHERE id_pengguna = ?
       AND status = 'aktif'
       AND tanggal_mulai <= NOW()
       AND tanggal_berakhir > NOW()
     ORDER BY tanggal_berakhir DESC
     LIMIT 1`,
    [userId],
  )

  const hasActive = activeSubs.length > 0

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
    [hasActive ? 1 : 0, userId],
  )

  return {
    isPremium: hasActive,
    subscription: hasActive ? activeSubs[0] : null,
  }
}

// KIRIM KODE OTP VERIFIKASI EMAIL SEBELUM REGISTER
router.post('/register/request-otp', otpRequestLimiter, async (req, res) => {
  try {
    const { name, email, password } = req.body || {}

    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof email !== 'string' ||
      !email.trim() ||
      typeof password !== 'string'
    ) {
      return res.status(400).json({
        success: false,
        message: 'Nama, email, dan kata sandi wajib diisi.',
      })
    }

    if (name.trim().length > 100 || email.trim().length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Nama atau email terlalu panjang.',
      })
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Kata sandi minimal 8 karakter.',
      })
    }

    const normalizedEmail = email.trim().toLowerCase()
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Format email tidak valid.',
      })
    }

    const [existingUsers] = await db.execute(
      'SELECT id_pengguna FROM pengguna WHERE email = ? LIMIT 1',
      [normalizedEmail],
    )

    if (existingUsers.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'Email ini sudah terdaftar.',
      })
    }

    if (!isEmailConfigured()) {
      return res.status(503).json({
        success: false,
        message:
          'Layanan pengiriman email belum dikonfigurasi di server. Hubungi admin TripMate.',
      })
    }

    const otp = createOtpEntry('register', normalizedEmail, REGISTER_OTP_TTL_MS)

    try {
      await sendRegisterOtpEmail({
        to: normalizedEmail,
        name: name.trim(),
        otp,
        expiresMinutes: 10,
      })
    } catch (mailError) {
      otpStore.delete(otpKey('register', normalizedEmail))
      console.error('Gagal mengirim email OTP pendaftaran:', mailError.message)
      return res.status(502).json({
        success: false,
        message:
          'Gagal mengirim kode verifikasi ke email tersebut. Pastikan alamat email aktif dan benar.',
      })
    }

    return res.json({
      success: true,
      message: `Kode verifikasi 6 digit telah dikirim ke ${normalizedEmail}. Periksa kotak masuk atau folder Spam.`,
    })
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      })
    }

    console.error('Request register OTP error:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat mengirim kode verifikasi.',
    })
  }
})

// REGISTER (WAJIB VERIFIKASI KODE OTP EMAIL REAL)
router.post('/register', authLimiter, async (req, res) => {
  try {
    const { name, email, password, otp } = req.body || {}

    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof email !== 'string' ||
      !email.trim() ||
      typeof password !== 'string'
    ) {
      return res.status(400).json({
        success: false,
        message: 'Nama, email, dan kata sandi wajib diisi.',
      })
    }

    if (name.trim().length > 100 || email.trim().length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Nama atau email terlalu panjang.',
      })
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Kata sandi minimal 8 karakter.',
      })
    }

    const normalizedEmail = email.trim().toLowerCase()

    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Format email tidak valid.',
      })
    }

    const otpCheck = verifyOtpEntry('register', normalizedEmail, otp)
    if (!otpCheck.ok) {
      return res.status(400).json({
        success: false,
        message: otpCheck.message,
      })
    }

    const [existingUsers] = await db.execute(
      'SELECT id_pengguna FROM pengguna WHERE email = ? LIMIT 1',
      [normalizedEmail],
    )

    if (existingUsers.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'Email ini sudah terdaftar.',
      })
    }

    const hashedPassword = await bcrypt.hash(password, 12)

    await db.execute(
      `INSERT INTO pengguna
       (nama, email, kata_sandi, peran, status_premium)
       VALUES (?, ?, ?, 'pengguna', FALSE)`,
      [name.trim(), normalizedEmail, hashedPassword],
    )

    return res.status(201).json({
      success: true,
      message: 'Email terverifikasi dan pendaftaran berhasil! Silakan masuk.',
    })
  } catch (error) {
    console.error('Register error:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat mendaftar.',
    })
  }
})

// LUPA KATA SANDI: KIRIM KODE RESET 6 DIGIT KE EMAIL TERDAFTAR
router.post('/forgot-password/request-otp', otpRequestLimiter, async (req, res) => {
  try {
    const { email } = req.body || {}

    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Email wajib diisi.',
      })
    }

    const normalizedEmail = email.trim().toLowerCase()
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Format email tidak valid.',
      })
    }

    const [users] = await db.execute(
      'SELECT id_pengguna, nama, email FROM pengguna WHERE email = ? LIMIT 1',
      [normalizedEmail],
    )

    if (users.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Email tersebut tidak terdaftar di TripMate.',
      })
    }

    if (!isEmailConfigured()) {
      return res.status(503).json({
        success: false,
        message: 'Layanan pengiriman email belum dikonfigurasi di server.',
      })
    }

    const otp = createOtpEntry('reset', normalizedEmail, RESET_OTP_TTL_MS)

    try {
      await sendPasswordResetOtpEmail({
        to: normalizedEmail,
        name: users[0].nama,
        otp,
        expiresMinutes: 15,
      })
    } catch (mailError) {
      otpStore.delete(otpKey('reset', normalizedEmail))
      console.error('Gagal mengirim email reset password:', mailError.message)
      return res.status(502).json({
        success: false,
        message:
          'Gagal mengirim kode reset ke email tersebut. Pastikan akun menggunakan alamat email aktif.',
      })
    }

    return res.json({
      success: true,
      message: `Kode reset kata sandi 6 digit telah dikirim ke ${normalizedEmail}. Periksa kotak masuk atau folder Spam.`,
    })
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      })
    }

    console.error('Request forgot password OTP error:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat memproses permintaan reset kata sandi.',
    })
  }
})

// LUPA KATA SANDI: VERIFIKASI KODE & SIMPAN KATA SANDI BARU
router.post('/forgot-password/reset', authLimiter, async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body || {}

    if (typeof email !== 'string' || !email.trim() || typeof newPassword !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Email, kode verifikasi, dan kata sandi baru wajib diisi.',
      })
    }

    const normalizedEmail = email.trim().toLowerCase()
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Format email tidak valid.',
      })
    }

    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Kata sandi baru minimal 8 karakter.',
      })
    }

    const otpCheck = verifyOtpEntry('reset', normalizedEmail, otp)
    if (!otpCheck.ok) {
      return res.status(400).json({
        success: false,
        message: otpCheck.message,
      })
    }

    const [users] = await db.execute(
      'SELECT id_pengguna FROM pengguna WHERE email = ? LIMIT 1',
      [normalizedEmail],
    )

    if (users.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Akun dengan email tersebut tidak ditemukan.',
      })
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12)

    await db.execute('UPDATE pengguna SET kata_sandi = ? WHERE id_pengguna = ?', [
      hashedPassword,
      users[0].id_pengguna,
    ])

    return res.json({
      success: true,
      message: 'Kata sandi berhasil diperbarui! Silakan masuk dengan kata sandi baru.',
    })
  } catch (error) {
    console.error('Reset password error:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat menyimpan kata sandi baru.',
    })
  }
})

// LOGIN
router.post('/login', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body || {}

    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email dan kata sandi wajib diisi.',
      })
    }

    const normalizedEmail = email.trim().toLowerCase()

    const [users] = await db.execute(
      `SELECT id_pengguna, nama, email, kata_sandi, peran, status_premium
       FROM pengguna
       WHERE email = ?
       LIMIT 1`,
      [normalizedEmail],
    )

    if (users.length === 0) {
      return res.status(401).json({
        success: false,
        message: 'Email atau kata sandi salah.',
      })
    }

    const user = users[0]
    const passwordValid = await bcrypt.compare(password, user.kata_sandi)

    if (!passwordValid) {
      return res.status(401).json({
        success: false,
        message: 'Email atau kata sandi salah.',
      })
    }

    if (!process.env.JWT_SECRET) {
      throw new Error('JWT_SECRET belum dikonfigurasi.')
    }

    const { isPremium } = await syncUserPremiumStatus(user.id_pengguna)

    const token = jwt.sign(
      {
        id: user.id_pengguna,
        role: user.peran,
      },
      process.env.JWT_SECRET,
      {
        expiresIn: '1d',
      },
    )

    return res.json({
      success: true,
      message: 'Login berhasil.',
      token,
      user: {
        id: user.id_pengguna,
        name: user.nama,
        email: user.email,
        role: user.peran,
        isPremium,
      },
    })
  } catch (error) {
    console.error('Login error:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat login.',
    })
  }
})

// LOGIN / DAFTAR DENGAN AKUN GOOGLE (GOOGLE IDENTITY SERVICES)
router.post('/google', authLimiter, async (req, res) => {
  try {
    const { credential } = req.body || {}
    const googleClientId = String(process.env.GOOGLE_CLIENT_ID || '').trim()

    if (!googleClientId) {
      return res.status(503).json({
        success: false,
        message: 'Login dengan Google belum dikonfigurasi di server.',
      })
    }

    if (typeof credential !== 'string' || !credential.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Token Google tidak ditemukan.',
      })
    }

    const googleClient = new OAuth2Client(googleClientId)
    let payload
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: credential.trim(),
        audience: googleClientId,
      })
      payload = ticket.getPayload()
    } catch (verifyError) {
      console.error('Google token verification failed:', verifyError.message)
      return res.status(401).json({
        success: false,
        message: 'Verifikasi akun Google gagal atau sesi Google kedaluwarsa. Silakan coba lagi.',
      })
    }

    if (!payload?.email || !payload.email_verified) {
      return res.status(400).json({
        success: false,
        message: 'Akun Google tidak memiliki alamat email terverifikasi.',
      })
    }

    const normalizedEmail = String(payload.email).trim().toLowerCase()
    const displayName =
      String(payload.name || normalizedEmail.split('@')[0] || 'Pengguna TripMate')
        .trim()
        .slice(0, 100)

    if (!process.env.JWT_SECRET) {
      throw new Error('JWT_SECRET belum dikonfigurasi.')
    }

    let [users] = await db.execute(
      `SELECT id_pengguna, nama, email, peran, status_premium
       FROM pengguna
       WHERE email = ?
       LIMIT 1`,
      [normalizedEmail],
    )

    let isNewUser = false
    let user

    if (users.length === 0) {
      isNewUser = true
      const randomPasswordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12)
      const [insertResult] = await db.execute(
        `INSERT INTO pengguna
         (nama, email, kata_sandi, peran, status_premium)
         VALUES (?, ?, ?, 'pengguna', FALSE)`,
        [displayName, normalizedEmail, randomPasswordHash],
      )

      user = {
        id_pengguna: insertResult.insertId,
        nama: displayName,
        email: normalizedEmail,
        peran: 'pengguna',
        status_premium: 0,
      }
    } else {
      user = users[0]
    }

    const { isPremium } = await syncUserPremiumStatus(user.id_pengguna)

    const token = jwt.sign(
      {
        id: user.id_pengguna,
        role: user.peran,
      },
      process.env.JWT_SECRET,
      {
        expiresIn: '1d',
      },
    )

    return res.json({
      success: true,
      message: isNewUser
        ? 'Akun berhasil dibuat dan masuk dengan Google.'
        : 'Login dengan Google berhasil.',
      token,
      user: {
        id: user.id_pengguna,
        name: user.nama,
        email: user.email,
        role: user.peran,
        isPremium,
      },
    })
  } catch (error) {
    console.error('Google login error:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat masuk dengan Google.',
    })
  }
})

// AMBIL PROFIL TERBARU & SINKRONISASI STATUS PREMIUM
router.get('/me', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id

    const [users] = await db.execute(
      `SELECT id_pengguna, nama, email, peran, status_premium
       FROM pengguna
       WHERE id_pengguna = ?
       LIMIT 1`,
      [userId],
    )

    if (users.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Data pengguna tidak ditemukan.',
      })
    }

    const user = users[0]
    const { isPremium, subscription } = await syncUserPremiumStatus(userId)

    return res.json({
      success: true,
      user: {
        id: user.id_pengguna,
        name: user.nama,
        email: user.email,
        role: user.peran,
        isPremium,
        subscription,
      },
    })
  } catch (error) {
    console.error('Get me error:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat mengambil profil pengguna.',
    })
  }
})

// UPDATE PROFIL
router.put('/profile', verifyToken, async (req, res) => {
  try {
    const { name, email } = req.body || {}

    if (typeof name !== 'string' || !name.trim() || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Nama dan email wajib diisi.',
      })
    }

    const normalizedName = name.trim()
    const normalizedEmail = email.trim().toLowerCase()

    if (normalizedName.length > 100 || normalizedEmail.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Nama atau email terlalu panjang.',
      })
    }

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

    if (!emailPattern.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Format email tidak valid.',
      })
    }

    const userId = req.user.id

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Identitas pengguna tidak ditemukan.',
      })
    }

    // Periksa apakah email sudah digunakan akun lain
    const [existingUsers] = await db.execute(
      `SELECT id_pengguna
       FROM pengguna
       WHERE email = ? AND id_pengguna != ?
       LIMIT 1`,
      [normalizedEmail, userId],
    )

    if (existingUsers.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'Email sudah digunakan oleh akun lain.',
      })
    }

    // Perbarui profil berdasarkan ID dari token
    const [updateResult] = await db.execute(
      `UPDATE pengguna
       SET nama = ?, email = ?
       WHERE id_pengguna = ?`,
      [normalizedName, normalizedEmail, userId],
    )

    if (updateResult.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: 'Data pengguna tidak ditemukan.',
      })
    }

    // Ambil data terbaru dari database
    const [updatedUsers] = await db.execute(
      `SELECT id_pengguna, nama, email, peran, status_premium
       FROM pengguna
       WHERE id_pengguna = ?
       LIMIT 1`,
      [userId],
    )

    const updatedUser = updatedUsers[0]

    return res.json({
      success: true,
      message: 'Profil berhasil diperbarui.',
      user: {
        id: updatedUser.id_pengguna,
        name: updatedUser.nama,
        email: updatedUser.email,
        role: updatedUser.peran,
        isPremium: Boolean(updatedUser.status_premium),
      },
    })
  } catch (error) {
    console.error('Update profile error:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat memperbarui profil.',
    })
  }
})

// UBAH KATA SANDI PENGGUNA YANG SEDANG LOGIN
router.put('/password', verifyToken, authLimiter, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {}

    if (
      typeof currentPassword !== 'string' ||
      !currentPassword ||
      typeof newPassword !== 'string' ||
      !newPassword
    ) {
      return res.status(400).json({
        success: false,
        message: 'Kata sandi saat ini dan kata sandi baru wajib diisi.',
      })
    }

    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Kata sandi baru minimal 8 karakter.',
      })
    }

    if (newPassword === currentPassword) {
      return res.status(400).json({
        success: false,
        message: 'Kata sandi baru harus berbeda dari kata sandi saat ini.',
      })
    }

    const userId = req.user.id
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Identitas pengguna tidak ditemukan.',
      })
    }

    const [users] = await db.execute(
      `SELECT id_pengguna, kata_sandi
       FROM pengguna
       WHERE id_pengguna = ?
       LIMIT 1`,
      [userId],
    )

    if (users.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Data pengguna tidak ditemukan.',
      })
    }

    const isMatch = await bcrypt.compare(currentPassword, users[0].kata_sandi)
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Kata sandi saat ini tidak sesuai.',
      })
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12)
    await db.execute(
      `UPDATE pengguna
       SET kata_sandi = ?
       WHERE id_pengguna = ?`,
      [hashedPassword, userId],
    )

    return res.json({
      success: true,
      message: 'Kata sandi berhasil diperbarui.',
    })
  } catch (error) {
    console.error('Change password error:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat memperbarui kata sandi.',
    })
  }
})

module.exports = router
