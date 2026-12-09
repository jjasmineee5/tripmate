/*
 * ============================================================================
 * FILE: backend/daftarBawaanRoutes.js (Route API Daftar Perlengkapan — /api/daftar-bawaan)
 * FUNGSI: Menyimpan, memuat, mengubah, menandai checklist, dan menghapus item
 *         barang bawaan di tabel daftar_barang & item_barang per perjalanan.
 * ============================================================================
 */
const express = require('express')
const router = express.Router()
const db = require('./database')
const { verifyToken } = require('./authMiddleware')

router.use(verifyToken)

// ========================================
// HELPER: MEMASTIKAN PERJALANAN MILIK USER
// ========================================
async function cekPerjalanan(userId, idPerjalanan) {
  const [rows] = await db.execute(
    `SELECT id_perjalanan
     FROM perjalanan
     WHERE id_perjalanan = ? AND id_pengguna = ?`,
    [idPerjalanan, userId],
  )

  return rows.length > 0
}

// ========================================
// GET: CEK PERJALANAN YANG SUDAH MEMILIKI DAFTAR PERLENGKAPAN
// ========================================
router.get('/status/list', async (req, res) => {
  try {
    const userId = req.user.id

    const [daftar] = await db.execute(
      `SELECT DISTINCT d.id_perjalanan
       FROM daftar_barang d
       JOIN perjalanan p ON d.id_perjalanan = p.id_perjalanan
       JOIN item_barang i ON i.id_daftar_barang = d.id_daftar_barang
       WHERE p.id_pengguna = ?`,
      [userId],
    )

    return res.json({
      success: true,
      data: daftar.map((item) => item.id_perjalanan),
    })
  } catch (error) {
    console.error('Gagal mengecek status daftar perlengkapan:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Gagal mengecek status daftar perlengkapan.',
    })
  }
})

// ========================================
// GET: MENGAMBIL DAFTAR BAWAAN PERJALANAN
// ========================================
router.get('/:id_perjalanan', async (req, res) => {
  try {
    const userId = req.user.id
    const idPerjalanan = Number(req.params.id_perjalanan)

    if (!Number.isInteger(idPerjalanan) || idPerjalanan <= 0) {
      return res.status(400).json({
        success: false,
        message: 'ID perjalanan tidak valid.',
      })
    }

    const valid = await cekPerjalanan(userId, idPerjalanan)

    if (!valid) {
      return res.status(404).json({
        success: false,
        message: 'Perjalanan tidak ditemukan atau bukan milik akun kamu.',
      })
    }

    const [daftar] = await db.execute(
      `SELECT *
       FROM daftar_barang
       WHERE id_perjalanan = ?
       LIMIT 1`,
      [idPerjalanan],
    )

    if (daftar.length === 0) {
      return res.json({
        success: true,
        daftar: null,
        items: [],
      })
    }

    const [items] = await db.execute(
      `SELECT *
       FROM item_barang
       WHERE id_daftar_barang = ?
       ORDER BY kategori ASC, id_item ASC`,
      [daftar[0].id_daftar_barang],
    )

    return res.json({
      success: true,
      daftar: daftar[0],
      items,
    })
  } catch (error) {
    console.error('Gagal mengambil daftar bawaan:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil daftar bawaan.',
    })
  }
})

// ========================================
// POST: MENYIMPAN DAFTAR BAWAAN
// ========================================
router.post('/', async (req, res) => {
  let connection

  try {
    const userId = req.user.id
    const { id_perjalanan, judul, deskripsi, items } = req.body || {}
    const parsedTripId = Number(id_perjalanan)

    if (!Number.isInteger(parsedTripId) || parsedTripId <= 0 || !Array.isArray(items)) {
      return res.status(400).json({
        success: false,
        message: 'ID perjalanan yang valid dan daftar barang wajib tersedia.',
      })
    }

    const valid = await cekPerjalanan(userId, parsedTripId)

    if (!valid) {
      return res.status(404).json({
        success: false,
        message: 'Perjalanan tidak ditemukan atau bukan milik akun kamu.',
      })
    }

    const validItems = items
      .map((item) => ({
        nama: String(item.nama || item.name || '').trim().slice(0, 100),
        kategori: String(item.kategori || item.category || 'Lainnya').trim().slice(0, 50) || 'Lainnya',
        status_pemeriksaan: item.status_pemeriksaan ? 1 : 0,
        catatan: item.catatan ? String(item.catatan).trim() : null,
      }))
      .filter((item) => item.nama)

    connection = await db.getConnection()
    await connection.beginTransaction()

    const [daftarRows] = await connection.execute(
      `SELECT id_daftar_barang
       FROM daftar_barang
       WHERE id_perjalanan = ?
       LIMIT 1`,
      [parsedTripId],
    )

    if (validItems.length === 0) {
      if (daftarRows.length > 0) {
        const existingId = daftarRows[0].id_daftar_barang
        await connection.execute('DELETE FROM item_barang WHERE id_daftar_barang = ?', [existingId])
        await connection.execute('DELETE FROM daftar_barang WHERE id_daftar_barang = ?', [existingId])
      }

      await connection.commit()
      return res.status(200).json({
        success: true,
        message: 'Daftar bawaan kosong telah dibersihkan.',
        id_daftar_barang: null,
      })
    }

    let idDaftarBarang

    if (daftarRows.length > 0) {
      idDaftarBarang = daftarRows[0].id_daftar_barang

      await connection.execute(
        `UPDATE daftar_barang
         SET judul = ?, deskripsi = ?, tanggal_diperbarui = CURRENT_TIMESTAMP
         WHERE id_daftar_barang = ?`,
        [judul || 'Daftar Bawaan', deskripsi || null, idDaftarBarang],
      )

      await connection.execute(
        `DELETE FROM item_barang
         WHERE id_daftar_barang = ?`,
        [idDaftarBarang],
      )
    } else {
      const [result] = await connection.execute(
        `INSERT INTO daftar_barang
         (id_perjalanan, judul, deskripsi)
         VALUES (?, ?, ?)`,
        [parsedTripId, judul || 'Daftar Bawaan', deskripsi || null],
      )

      idDaftarBarang = result.insertId
    }

    for (const item of validItems) {
      await connection.execute(
        `INSERT INTO item_barang
         (id_daftar_barang, nama, kategori, status_pemeriksaan, catatan)
         VALUES (?, ?, ?, ?, ?)`,
        [
          idDaftarBarang,
          item.nama,
          item.kategori,
          item.status_pemeriksaan,
          item.catatan,
        ],
      )
    }

    await connection.commit()

    return res.status(201).json({
      success: true,
      message: 'Daftar bawaan berhasil disimpan.',
      id_daftar_barang: idDaftarBarang,
    })
  } catch (error) {
    if (connection) await connection.rollback()

    console.error('Gagal menyimpan daftar bawaan:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Gagal menyimpan daftar bawaan.',
    })
  } finally {
    if (connection) connection.release()
  }
})

// ========================================
// PUT: MEMPERBARUI CHECKLIST ATAU DATA ITEM BARANG (UC-012 & UC-013)
// ========================================
router.put('/item/:id_item', async (req, res) => {
  try {
    const userId = req.user.id
    const idItem = Number(req.params.id_item)
    const { status_pemeriksaan, nama, kategori, catatan } = req.body || {}

    if (!Number.isInteger(idItem) || idItem <= 0) {
      return res.status(400).json({
        success: false,
        message: 'ID item tidak valid.',
      })
    }

    const hasStatus = status_pemeriksaan !== undefined
    const hasNama = nama !== undefined
    const hasKategori = kategori !== undefined
    const hasCatatan = catatan !== undefined

    if (!hasStatus && !hasNama && !hasKategori && !hasCatatan) {
      return res.status(400).json({
        success: false,
        message: 'Tidak ada perubahan item yang dikirim.',
      })
    }

    if (hasStatus && ![0, 1, true, false].includes(status_pemeriksaan)) {
      return res.status(400).json({
        success: false,
        message: 'Status checklist tidak valid.',
      })
    }

    if (hasNama && (typeof nama !== 'string' || !nama.trim() || nama.trim().length > 100)) {
      return res.status(400).json({
        success: false,
        message: 'Nama barang wajib diisi dan maksimal 100 karakter.',
      })
    }

    const [items] = await db.execute(
      `SELECT i.id_item, i.nama, i.kategori, i.status_pemeriksaan, i.catatan
       FROM item_barang i
       JOIN daftar_barang d
         ON i.id_daftar_barang = d.id_daftar_barang
       JOIN perjalanan p
         ON d.id_perjalanan = p.id_perjalanan
       WHERE i.id_item = ?
         AND p.id_pengguna = ?`,
      [idItem, userId],
    )

    if (items.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Barang tidak ditemukan.',
      })
    }

    const current = items[0]
    const nextNama = hasNama ? nama.trim() : current.nama
    const nextKategori = hasKategori ? String(kategori || 'Lainnya').trim().slice(0, 50) : current.kategori
    const nextStatus = hasStatus ? (status_pemeriksaan ? 1 : 0) : current.status_pemeriksaan
    const nextCatatan = hasCatatan ? (catatan ? String(catatan).trim() : null) : current.catatan

    await db.execute(
      `UPDATE item_barang
       SET nama = ?,
           kategori = ?,
           status_pemeriksaan = ?,
           catatan = ?,
           tanggal_diperbarui = CURRENT_TIMESTAMP
       WHERE id_item = ?`,
      [nextNama, nextKategori, nextStatus, nextCatatan, idItem],
    )

    return res.json({
      success: true,
      message: 'Item barang berhasil diperbarui.',
    })
  } catch (error) {
    console.error('Gagal memperbarui item barang:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Gagal memperbarui item barang.',
    })
  }
})

// ========================================
// DELETE: MENGHAPUS SATU ITEM BARANG (UC-014)
// ========================================
router.delete('/item/:id_item', async (req, res) => {
  try {
    const userId = req.user.id
    const idItem = Number(req.params.id_item)

    if (!Number.isInteger(idItem) || idItem <= 0) {
      return res.status(400).json({
        success: false,
        message: 'ID item tidak valid.',
      })
    }

    const [items] = await db.execute(
      `SELECT i.id_item
       FROM item_barang i
       JOIN daftar_barang d ON i.id_daftar_barang = d.id_daftar_barang
       JOIN perjalanan p ON d.id_perjalanan = p.id_perjalanan
       WHERE i.id_item = ? AND p.id_pengguna = ?`,
      [idItem, userId],
    )

    if (items.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Barang tidak ditemukan.',
      })
    }

    await db.execute('DELETE FROM item_barang WHERE id_item = ?', [idItem])

    return res.json({
      success: true,
      message: 'Item barang berhasil dihapus.',
    })
  } catch (error) {
    console.error('Gagal menghapus item barang:', error.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal menghapus item barang.',
    })
  }
})

module.exports = router
