/*
 * ============================================================================
 * FILE: src/main.js (Entry Point Frontend Vue 3)
 * FUNGSI: Titik awal jalannya aplikasi frontend TripMate di browser.
 * CARA KERJA: Memuat CSS global (main.css), mendaftarkan Vue Router, lalu
 *             menempelkan komponen utama App.vue ke <div id="app"> di index.html.
 * ============================================================================
 */
import './assets/main.css'

import { createApp } from 'vue'
import App from './App.vue'
import router from './router'

const app = createApp(App)

app.use(router)
app.mount('#app')
