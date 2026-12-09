/*
 * ============================================================================
 * FILE: backend/database.js (Koneksi Database MySQL)
 * FUNGSI: Membuat pool koneksi MySQL ke database tripmate_db menggunakan
 *         konfigurasi dari backend/.env (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD,
 *         DB_NAME, dan opsi DB_SSL untuk database cloud saat deploy).
 * ============================================================================
 */
const mysql = require('mysql2/promise')
require('dotenv').config()

const db = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'tripmate',
  password: process.env.DB_PASSWORD || 'ippl_jasmine',
  database: process.env.DB_NAME || 'tripmate_db',
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  dateStrings: true,
})

module.exports = db
