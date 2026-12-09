/*
 * ============================================================================
 * FILE: backend/rateLimitMiddleware.js (Middleware Pembatas Spam / Brute Force)
 * FUNGSI: Membatasi jumlah request dalam rentang waktu tertentu (HTTP 429)
 *         untuk mencegah spam OTP, brute-force login, dan penyalahgunaan API AI.
 * ============================================================================
 */
// Rate limiter in-memory ringan untuk mencegah spam API & brute-force saat deploy
function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 20, message, keyGenerator } = {}) {
  const hits = new Map()

  // Bersihkan entri kedaluwarsa secara berkala agar memori tetap ringan
  const cleanupTimer = setInterval(() => {
    const now = Date.now()
    for (const [key, timestamps] of hits.entries()) {
      const valid = timestamps.filter((t) => now - t < windowMs)
      if (valid.length === 0) hits.delete(key)
      else hits.set(key, valid)
    }
  }, Math.min(windowMs, 5 * 60 * 1000))

  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref()
  }

  return function rateLimiter(req, res, next) {
    const now = Date.now()
    const key = keyGenerator
      ? keyGenerator(req)
      : req.user?.id
        ? `user:${req.user.id}`
        : `ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`

    const existing = hits.get(key) || []
    const recent = existing.filter((t) => now - t < windowMs)

    if (recent.length >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000))
      res.setHeader('Retry-After', String(retryAfterSec))
      return res.status(429).json({
        success: false,
        message:
          message ||
          `Terlalu banyak permintaan. Silakan tunggu sekitar ${Math.ceil(retryAfterSec / 60)} menit sebelum mencoba lagi.`,
      })
    }

    recent.push(now)
    hits.set(key, recent)
    next()
  }
}

module.exports = { createRateLimiter }
