/*
 * ============================================================================
 * FILE: backend/emailService.js (Layanan Kirim Email Nyata via Gmail SMTP)
 * FUNGSI: Mengirim 3 jenis email otomatis dari tripmate.official.id@gmail.com:
 *         1. Kode OTP 6 digit saat registrasi akun baru
 *         2. Kode OTP 6 digit saat lupa kata sandi
 *         3. E-Konfirmasi pemesanan tiket setelah pembayaran terkonfirmasi
 * ============================================================================
 */
const nodemailer = require('nodemailer')

let cachedTransporter = null
const bookingContactMap = new Map()
const sentBookingEmailIds = new Set()

function rememberBookingContact(bookingId, contact) {
  if (!bookingId || !contact?.email) return
  if (bookingContactMap.size > 500) {
    const firstKey = bookingContactMap.keys().next().value
    if (firstKey !== undefined) bookingContactMap.delete(firstKey)
  }
  bookingContactMap.set(Number(bookingId), {
    email: String(contact.email).trim().toLowerCase(),
    name: String(contact.name || '').trim(),
  })
}

function getSmtpConfig() {
  const user = String(process.env.SMTP_USER || '').trim()
  const pass = String(process.env.SMTP_PASS || '').replace(/\s+/g, '')
  const host = String(process.env.SMTP_HOST || '').trim()
  const port = Number(process.env.SMTP_PORT) || 587
  const fromName = String(process.env.SMTP_FROM_NAME || 'TripMate').trim()
  const brevoApiKey = String(process.env.BREVO_API_KEY || '').trim()
  const senderEmail = String(
    process.env.BREVO_SENDER_EMAIL || user || 'tripmate.official.id@gmail.com',
  ).trim()
  return { user, pass, host, port, fromName, brevoApiKey, senderEmail }
}

function isEmailConfigured() {
  const { user, pass, brevoApiKey, senderEmail } = getSmtpConfig()
  return Boolean((brevoApiKey && senderEmail) || (user && pass))
}

function getTransporter() {
  if (cachedTransporter) return cachedTransporter

  const { user, pass, host, port } = getSmtpConfig()
  if (!user || !pass) {
    const err = new Error(
      'Layanan email belum dikonfigurasi. Periksa SMTP_USER dan SMTP_PASS di backend/.env.',
    )
    err.statusCode = 503
    throw err
  }

  cachedTransporter = host
    ? nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      })
    : nodemailer.createTransport({
        service: 'gmail',
        auth: { user, pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      })

  return cachedTransporter
}

async function verifyEmailConnection() {
  const transporter = getTransporter()
  return transporter.verify()
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatRupiah(amount) {
  return `Rp${Number(amount || 0).toLocaleString('id-ID')}`
}

function wrapEmailLayout({ badge, title, bodyHtml }) {
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#dceafa;font-family:'Segoe UI',Arial,sans-serif;color:#24344d;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #d4e4f7;">
          <tr>
            <td style="background:linear-gradient(90deg,#293f58,#347bd0);padding:24px 28px;color:#ffffff;">
              <p style="margin:0;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#dbeafe;">
                ${escapeHtml(badge)}
              </p>
              <h1 style="margin:6px 0 0;font-size:22px;font-weight:700;color:#ffffff;">
                ${escapeHtml(title)}
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="background:#f5f9ff;padding:16px 28px;border-top:1px solid #e2eaf5;text-align:center;font-size:12px;color:#64748b;">
              Email ini dikirim otomatis oleh <strong>TripMate</strong>. Jangan bagikan kode rahasia Anda kepada siapa pun.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

async function sendViaBrevo({ to, subject, text, html, fromName, senderEmail, brevoApiKey }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)

  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': brevoApiKey,
      },
      body: JSON.stringify({
        sender: { name: fromName, email: senderEmail },
        to: [{ email: String(to).trim() }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
      signal: controller.signal,
    })

    const result = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(result.message || `Brevo API error (${response.status})`)
    }
    return result
  } finally {
    clearTimeout(timer)
  }
}

async function sendMail({ to, subject, text, html }) {
  const { user, fromName, brevoApiKey, senderEmail } = getSmtpConfig()

  // Di produksi (mis. Railway yang memblokir port SMTP 465/587), gunakan Brevo HTTPS API
  if (brevoApiKey) {
    return sendViaBrevo({ to, subject, text, html, fromName, senderEmail, brevoApiKey })
  }

  const transporter = getTransporter()
  return transporter.sendMail({
    from: `"${fromName}" <${user}>`,
    to,
    subject,
    text,
    html,
  })
}

async function sendRegisterOtpEmail({ to, name, otp, expiresMinutes = 10 }) {
  const safeName = escapeHtml(name || 'Traveler')
  const safeOtp = escapeHtml(otp)

  const html = wrapEmailLayout({
    badge: 'TRIPMATE · VERIFIKASI EMAIL',
    title: 'Kode Verifikasi Pendaftaran',
    bodyHtml: `
      <p style="margin:0 0 14px;font-size:15px;line-height:1.6;">Halo <strong>${safeName}</strong>,</p>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#475569;">
        Terima kasih telah mendaftar di TripMate! Masukkan kode verifikasi berikut pada halaman pendaftaran untuk memastikan alamat email ini benar milikmu:
      </p>
      <div style="margin:22px 0;padding:18px;border-radius:14px;background:#f0f7ff;border:1px dashed #347bd0;text-align:center;">
        <span style="font-size:32px;font-weight:800;letter-spacing:8px;color:#2878d0;">${safeOtp}</span>
      </div>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#64748b;">
        Kode ini berlaku selama <strong>${expiresMinutes} menit</strong>. Jika kamu tidak merasa mendaftar di TripMate, abaikan saja email ini.
      </p>
    `,
  })

  return sendMail({
    to,
    subject: `${otp} adalah kode verifikasi pendaftaran TripMate`,
    text: `Halo ${name || 'Traveler'}, kode verifikasi pendaftaran TripMate kamu adalah ${otp}. Kode berlaku selama ${expiresMinutes} menit.`,
    html,
  })
}

async function sendPasswordResetOtpEmail({ to, name, otp, expiresMinutes = 15 }) {
  const safeName = escapeHtml(name || 'Traveler')
  const safeOtp = escapeHtml(otp)

  const html = wrapEmailLayout({
    badge: 'TRIPMATE · RESET KATA SANDI',
    title: 'Kode Reset Kata Sandi',
    bodyHtml: `
      <p style="margin:0 0 14px;font-size:15px;line-height:1.6;">Halo <strong>${safeName}</strong>,</p>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#475569;">
        Kami menerima permintaan untuk mengatur ulang kata sandi akun TripMate kamu. Gunakan kode berikut untuk membuat kata sandi baru:
      </p>
      <div style="margin:22px 0;padding:18px;border-radius:14px;background:#fffbeb;border:1px dashed #d97706;text-align:center;">
        <span style="font-size:32px;font-weight:800;letter-spacing:8px;color:#b45309;">${safeOtp}</span>
      </div>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#64748b;">
        Kode berlaku selama <strong>${expiresMinutes} menit</strong>. Jika kamu tidak meminta reset kata sandi, abaikan email ini — kata sandimu tetap aman.
      </p>
    `,
  })

  return sendMail({
    to,
    subject: `${otp} adalah kode reset kata sandi TripMate`,
    text: `Halo ${name || 'Traveler'}, kode reset kata sandi TripMate kamu adalah ${otp}. Kode berlaku selama ${expiresMinutes} menit.`,
    html,
  })
}

async function sendBookingConfirmationEmail({ to, booking }) {
  const safeCode = escapeHtml(booking.kode_pemesanan || '-')
  const safeStatus = escapeHtml(booking.status || 'Lunas')
  const safeContactName = escapeHtml(booking.contactName || booking.nama_pengguna || 'Traveler')
  const safePassengers = Array.isArray(booking.passengers) && booking.passengers.length > 0
    ? booking.passengers.map((p) => escapeHtml(p)).join(', ')
    : escapeHtml(booking.daftar_penumpang || safeContactName)

  const outboundHtml = `
    <div style="margin:14px 0;padding:16px;border-radius:14px;background:#f5f9ff;border:1px solid #dbeafe;">
      <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:1.2px;color:#347bd0;text-transform:uppercase;">
        Penerbangan Pergi
      </p>
      <p style="margin:0;font-size:16px;font-weight:700;color:#24344d;">
        ${escapeHtml(booking.origin || '-')} → ${escapeHtml(booking.destination || '-')}
      </p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;">
        ${escapeHtml(booking.airline || '-')} (${escapeHtml(booking.flightCode || '-')})
      </p>
      <p style="margin:4px 0 0;font-size:13px;color:#64748b;">
        Keberangkatan: ${escapeHtml(booking.departureTime || '-')} · Kedatangan: ${escapeHtml(booking.arrivalTime || '-')}
      </p>
    </div>
  `

  const returnHtml = booking.returnFlight
    ? `
      <div style="margin:14px 0;padding:16px;border-radius:14px;background:#f5f9ff;border:1px solid #dbeafe;">
        <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:1.2px;color:#347bd0;text-transform:uppercase;">
          Penerbangan Pulang
        </p>
        <p style="margin:0;font-size:16px;font-weight:700;color:#24344d;">
          ${escapeHtml(booking.returnFlight.origin || '-')} → ${escapeHtml(booking.returnFlight.destination || '-')}
        </p>
        <p style="margin:6px 0 0;font-size:13px;color:#475569;">
          ${escapeHtml(booking.returnFlight.airline || '-')} (${escapeHtml(booking.returnFlight.flightCode || '-')})
        </p>
        <p style="margin:4px 0 0;font-size:13px;color:#64748b;">
          Keberangkatan: ${escapeHtml(booking.returnFlight.departureTime || '-')} · Kedatangan: ${escapeHtml(booking.returnFlight.arrivalTime || '-')}
        </p>
      </div>
    `
    : ''

  const html = wrapEmailLayout({
    badge: 'TRIPMATE · KONFIRMASI PEMESANAN TIKET',
    title: 'Pemesanan Tiket Berhasil!',
    bodyHtml: `
      <p style="margin:0 0 14px;font-size:15px;line-height:1.6;">Halo <strong>${safeContactName}</strong>,</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#475569;">
        Pembayaran tiket penerbangan kamu telah terverifikasi. Berikut ringkasan e-konfirmasi pemesanan TripMate kamu:
      </p>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:14px;font-size:13px;border-collapse:collapse;">
        <tr>
          <td style="padding:8px 0;color:#64748b;border-bottom:1px solid #edf2f8;">Kode Pemesanan</td>
          <td align="right" style="padding:8px 0;font-weight:700;color:#2878d0;border-bottom:1px solid #edf2f8;">${safeCode}</td>
        </tr>
        <tr>
          <td style="padding:8px 0;color:#64748b;border-bottom:1px solid #edf2f8;">Status Pembayaran</td>
          <td align="right" style="padding:8px 0;font-weight:700;color:#059669;border-bottom:1px solid #edf2f8;">✓ ${safeStatus}</td>
        </tr>
        <tr>
          <td style="padding:8px 0;color:#64748b;border-bottom:1px solid #edf2f8;">Penumpang</td>
          <td align="right" style="padding:8px 0;font-weight:600;color:#24344d;border-bottom:1px solid #edf2f8;">${safePassengers}</td>
        </tr>
        <tr>
          <td style="padding:10px 0;font-weight:700;color:#24344d;">Total Pembayaran</td>
          <td align="right" style="padding:10px 0;font-size:16px;font-weight:800;color:#2878d0;">${escapeHtml(formatRupiah(booking.total_harga))}</td>
        </tr>
      </table>

      ${outboundHtml}
      ${returnHtml}

      <p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:#64748b;">
        Kamu dapat melihat riwayat tiket, menyusun <strong>Rencana Perjalanan AI</strong>, serta menyiapkan <strong>Daftar Perlengkapan</strong> kapan saja di aplikasi TripMate.
      </p>
    `,
  })

  return sendMail({
    to,
    subject: `Konfirmasi Pemesanan Tiket TripMate — ${booking.kode_pemesanan || ''}`,
    text: `Halo ${booking.contactName || 'Traveler'}, pemesanan tiket TripMate (${booking.kode_pemesanan}) telah ${booking.status || 'Lunas'}. Rute: ${booking.origin} -> ${booking.destination} (${booking.airline} ${booking.flightCode}). Total: ${formatRupiah(booking.total_harga)}.`,
    html,
  })
}

async function sendBookingConfirmationEmailById(db, bookingId) {
  const id = Number(bookingId)
  if (!Number.isInteger(id) || id <= 0) return false
  if (!isEmailConfigured()) return false
  if (sentBookingEmailIds.has(id)) return false

  try {
    const [rows] = await db.execute(
      `SELECT
         pm.id_pemesanan,
         pm.kode_pemesanan,
         pm.status,
         pm.total_harga,
         pg.nama AS nama_pengguna,
         pg.email AS email_pengguna,
         pn.maskapai,
         pn.kode_penerbangan,
         pn.bandara_keberangkatan,
         pn.bandara_kedatangan,
         pn.waktu_keberangkatan,
         pn.waktu_kedatangan,
         pn2.maskapai AS maskapai_pulang,
         pn2.kode_penerbangan AS kode_penerbangan_pulang,
         pn2.bandara_keberangkatan AS bandara_keberangkatan_pulang,
         pn2.bandara_kedatangan AS bandara_kedatangan_pulang,
         pn2.waktu_keberangkatan AS waktu_keberangkatan_pulang,
         pn2.waktu_kedatangan AS waktu_kedatangan_pulang
       FROM pemesanan pm
       JOIN pengguna pg ON pm.id_pengguna = pg.id_pengguna
       JOIN penerbangan pn ON pm.id_penerbangan = pn.id_penerbangan
       LEFT JOIN penerbangan pn2 ON pm.id_penerbangan_pulang = pn2.id_penerbangan
       WHERE pm.id_pemesanan = ?
       LIMIT 1`,
      [id],
    )

    if (rows.length === 0) return false
    const row = rows[0]

    const [passengerRows] = await db.execute(
      `SELECT nama_lengkap FROM penumpang WHERE id_pemesanan = ? ORDER BY id_penumpang ASC`,
      [id],
    )

    const remembered = bookingContactMap.get(id)
    const recipientEmail = remembered?.email || row.email_pengguna
    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      return false
    }

    const bookingPayload = {
      kode_pemesanan: row.kode_pemesanan,
      status: row.status === 'Terkonfirmasi' ? 'Lunas / Terkonfirmasi' : row.status,
      total_harga: row.total_harga,
      contactName: remembered?.name || row.nama_pengguna,
      passengers: passengerRows.map((p) => p.nama_lengkap),
      airline: row.maskapai,
      flightCode: row.kode_penerbangan,
      origin: row.bandara_keberangkatan,
      destination: row.bandara_kedatangan,
      departureTime: row.waktu_keberangkatan,
      arrivalTime: row.waktu_kedatangan,
      returnFlight: row.maskapai_pulang
        ? {
            airline: row.maskapai_pulang,
            flightCode: row.kode_penerbangan_pulang,
            origin: row.bandara_keberangkatan_pulang,
            destination: row.bandara_kedatangan_pulang,
            departureTime: row.waktu_keberangkatan_pulang,
            arrivalTime: row.waktu_kedatangan_pulang,
          }
        : null,
    }

    sentBookingEmailIds.add(id)
    await sendBookingConfirmationEmail({ to: recipientEmail, booking: bookingPayload })
    return true
  } catch (error) {
    sentBookingEmailIds.delete(id)
    console.error('Gagal mengirim email konfirmasi pemesanan:', error.message)
    return false
  }
}

module.exports = {
  isEmailConfigured,
  verifyEmailConnection,
  rememberBookingContact,
  sendRegisterOtpEmail,
  sendPasswordResetOtpEmail,
  sendBookingConfirmationEmail,
  sendBookingConfirmationEmailById,
}
