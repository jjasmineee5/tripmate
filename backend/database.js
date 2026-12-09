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

const dbHost = String(process.env.DB_HOST || 'localhost').trim()
const dbPort = Number(String(process.env.DB_PORT || '3306').trim()) || 3306
const dbUser = String(process.env.DB_USER || 'tripmate').trim()
const dbPassword = String(process.env.DB_PASSWORD || 'ippl_jasmine').trim()
const dbName = String(process.env.DB_NAME || 'tripmate_db').trim()
const useSsl =
  String(process.env.DB_SSL || '').trim().toLowerCase() === 'true' ||
  dbHost.toLowerCase().includes('aivencloud.com')

const db = mysql.createPool({
  host: dbHost,
  port: dbPort,
  user: dbUser,
  password: dbPassword,
  database: dbName,
  ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  dateStrings: true,
})

module.exports = db
