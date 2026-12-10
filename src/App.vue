<!--
  ============================================================================
  FILE: src/App.vue (Kerangka Utama / Layout Global TripMate)
  FUNGSI: Menampilkan Navbar (berbeda otomatis untuk Tamu, Pengguna, dan Admin),
          area konten halaman aktif (<RouterView />), fungsi Logout, serta Footer.
  ============================================================================
-->
<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import tripmateLogo from './assets/images/TripMate logo.png'

const route = useRoute()
const router = useRouter()
const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')

const menuOpen = ref(false)
const currentUser = ref(null)

const navLinks = [
  { label: 'Beranda', path: '/' },
  { label: 'Cari Tiket', path: '/flights' },
  { label: 'Rencana Perjalanan', path: '/itinerary' },
  { label: 'Daftar Perlengkapan', path: '/packing-list' },
  { label: 'Destinasi', path: '/destinations' },
]

const isLoggedIn = computed(() => currentUser.value !== null)

// Navbar mengikuti role akun yang sedang login
const isAdminArea = computed(() => currentUser.value?.role === 'admin')

// Memeriksa status Premium pengguna
const isPremium = computed(() => {
  return (
    currentUser.value?.status_premium == 1 ||
    currentUser.value?.is_premium === true ||
    currentUser.value?.isPremium === true
  )
})

function loadCurrentUser() {
  try {
    const savedUser = localStorage.getItem('tripmate-current-user')
    currentUser.value = savedUser ? JSON.parse(savedUser) : null
  } catch {
    currentUser.value = null
  }
}

// Mengambil profil & status Premium terbaru dari backend (GET /api/auth/me)
// Jika token sudah kadaluarsa (HTTP 401), sesi di browser otomatis dibersihkan
async function syncCurrentUser() {
  const token = localStorage.getItem('tripmate-token')
  if (!token) return

  try {
    const response = await fetch(`${API_ORIGIN}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })

    if (response.status === 401) {
      localStorage.removeItem('tripmate-token')
      localStorage.removeItem('tripmate-current-user')
      currentUser.value = null
      return
    }

    const result = await response.json()
    if (response.ok && result.success && result.user) {
      currentUser.value = result.user
      localStorage.setItem('tripmate-current-user', JSON.stringify(result.user))
    }
  } catch {
    // Abaikan jika server sementara tidak terjangkau
  }
}

function handleStorageChange(event) {
  if (event.key === 'tripmate-current-user' || event.key === null) {
    loadCurrentUser()
  }
}

// Tombol "Keluar" di Navbar: meminta konfirmasi dulu, membersihkan seluruh data sesi
// di localStorage agar tidak bocor ke akun lain, lalu mengarahkan ke halaman /login
function logout() {
  if (!window.confirm('Apakah kamu yakin ingin keluar dari akun TripMate?')) {
    return
  }

  localStorage.removeItem('tripmate-token')
  localStorage.removeItem('tripmate-current-user')
  localStorage.removeItem('tripmate-selected-flight')
  localStorage.removeItem('tripmate-latest-booking')
  localStorage.removeItem('tripmate-bookings')

  currentUser.value = null
  menuOpen.value = false

  router.push('/login')
}

watch(
  () => route.fullPath,
  () => {
    loadCurrentUser()
    menuOpen.value = false
  },
)

onMounted(() => {
  loadCurrentUser()
  syncCurrentUser()
  window.addEventListener('storage', handleStorageChange)
  window.addEventListener('focus', loadCurrentUser)
})

onUnmounted(() => {
  window.removeEventListener('storage', handleStorageChange)
  window.removeEventListener('focus', loadCurrentUser)
})
</script>

<template>
  <div class="min-h-screen w-full bg-[#dceafa]">
    <!-- NAVBAR ADMIN -->
    <header v-if="isAdminArea" class="sticky top-0 z-50 w-full bg-[#f5f9ff] shadow-sm">
      <nav
        class="mx-auto flex min-h-[68px] w-full max-w-[1440px] items-center justify-between gap-3 px-4 sm:min-h-[80px] sm:px-5 lg:px-8"
      >
        <!-- Logo Admin -->
        <RouterLink to="/admin/dashboard" aria-label="Dashboard Admin" class="flex shrink-0 items-center gap-2">
          <img
            :src="tripmateLogo"
            alt="TripMate"
            class="h-11 w-auto object-contain sm:h-[64px] lg:h-[75px]"
          />
          <span
            class="rounded-full bg-blue-100 px-2.5 py-1 text-[10px] font-bold tracking-wider text-[#347bd0] md:hidden"
          >
            ADMIN
          </span>
        </RouterLink>

        <!-- Identitas Admin (Desktop / Tablet) -->
        <div class="hidden items-center gap-3 md:flex lg:gap-4">
          <span
            class="rounded-full bg-blue-100 px-3 py-1.5 text-xs font-bold tracking-wider text-[#347bd0]"
          >
            ADMIN
          </span>

          <span class="max-w-[160px] truncate text-sm font-semibold text-[#263951] lg:max-w-none">
            Hai, {{ currentUser?.name || 'Admin' }}
          </span>

          <RouterLink
            to="/profile"
            class="rounded-full border border-[#347bd0] px-4 py-2 text-sm font-medium text-[#347bd0] transition hover:bg-blue-50 sm:px-5"
          >
            Profil Saya
          </RouterLink>

          <button
            type="button"
            class="rounded-full border border-[#347bd0] px-4 py-2 text-sm font-medium text-[#347bd0] transition hover:bg-blue-50 sm:px-6"
            @click="logout"
          >
            Keluar
          </button>
        </div>

        <!-- Tombol Menu Mobile Admin -->
        <button
          type="button"
          class="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-200 bg-white text-[#263951] md:hidden"
          :aria-expanded="menuOpen"
          aria-label="Menu Admin"
          @click="menuOpen = !menuOpen"
        >
          {{ menuOpen ? '✕' : '☰' }}
        </button>
      </nav>

      <!-- Dropdown Mobile Admin -->
      <div
        v-if="menuOpen"
        class="border-t border-blue-100 bg-white px-4 py-4 shadow-md md:hidden"
      >
        <p class="mb-3 text-sm font-semibold text-[#263951]">
          Hai, {{ currentUser?.name || 'Admin' }}
        </p>
        <div class="flex flex-col gap-2.5">
          <RouterLink
            to="/admin/dashboard"
            class="rounded-xl bg-blue-50 px-4 py-2.5 text-center text-sm font-semibold text-[#347bd0]"
            @click="menuOpen = false"
          >
            Dashboard Admin
          </RouterLink>
          <RouterLink
            to="/profile"
            class="rounded-xl border border-[#347bd0] px-4 py-2.5 text-center text-sm font-semibold text-[#347bd0]"
            @click="menuOpen = false"
          >
            Profil Saya
          </RouterLink>
          <button
            type="button"
            class="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-600"
            @click="logout"
          >
            Keluar
          </button>
        </div>
      </div>
    </header>

    <!-- NAVBAR PENGGUNA -->
    <header v-else class="sticky top-0 z-50 w-full bg-[#f5f9ff]">
      <nav
        class="mx-auto flex min-h-[72px] w-full max-w-[1440px] items-center justify-between gap-5 px-5 lg:px-8"
      >
        <!-- Logo Pengguna -->
        <RouterLink to="/" aria-label="TripMate Beranda" class="shrink-0">
          <img :src="tripmateLogo" alt="TripMate" class="h-[75px] w-[222px] object-contain" />
        </RouterLink>

        <!-- Menu Navigasi -->
        <div class="hidden items-center gap-7 lg:flex">
          <RouterLink
            v-for="link in navLinks"
            :key="link.path"
            :to="link.path"
            class="border-b-2 py-2 text-[15px] transition"
            :class="
              route.path === link.path
                ? 'border-[#347bd0] font-semibold text-[#263951]'
                : 'border-transparent text-[#263951] hover:border-[#347bd0]'
            "
          >
            {{ link.label }}
          </RouterLink>
        </div>

        <!-- Login / Informasi Pengguna -->
        <div class="hidden shrink-0 items-center gap-2 md:flex">
          <template v-if="!isLoggedIn">
            <RouterLink
              to="/login"
              class="rounded-full border border-[#347bd0] px-6 py-2 text-sm text-[#347bd0] transition hover:bg-blue-50"
            >
              Masuk
            </RouterLink>

            <RouterLink
              to="/register"
              class="rounded-full bg-[#347bd0] px-6 py-2 text-sm text-white transition hover:bg-blue-700"
            >
              Daftar
            </RouterLink>
          </template>

          <template v-else>
            <span class="max-w-[150px] truncate text-sm font-semibold text-[#263951]">
              Hai, {{ currentUser.name }}
            </span>

            <!-- Badge Status -->
            <span
              class="rounded-full px-3 py-1.5 text-xs font-bold tracking-wider"
              :class="isPremium ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'"
            >
              {{ isPremium ? 'PREMIUM ✨' : 'FREE' }}
            </span>

            <!-- Upgrade hanya untuk pengguna Free -->
            <RouterLink
              v-if="!isPremium"
              to="/premium"
              class="rounded-full bg-[#347bd0] px-5 py-2 text-sm font-medium text-white transition hover:bg-blue-700"
            >
              Upgrade Premium
            </RouterLink>

            <RouterLink
              to="/profile"
              class="rounded-full border border-[#347bd0] px-5 py-2 text-sm text-[#347bd0] transition hover:bg-blue-50"
            >
              Profil Saya
            </RouterLink>

            <button
              type="button"
              class="rounded-full border border-[#347bd0] px-5 py-2 text-sm text-[#347bd0] transition hover:bg-blue-50"
              @click="logout"
            >
              Keluar
            </button>
          </template>
        </div>

        <!-- Tombol Menu Mobile -->
        <button
          type="button"
          class="rounded-lg border border-slate-200 px-3 py-2 text-xl md:hidden"
          :aria-expanded="menuOpen"
          aria-label="Buka menu navigasi"
          @click="menuOpen = !menuOpen"
        >
          {{ menuOpen ? '✕' : '☰' }}
        </button>
      </nav>

      <!-- MENU MOBILE -->
      <div v-if="menuOpen" class="border-t border-slate-200 bg-[#f5f9ff] p-4 md:hidden">
        <div class="flex flex-col gap-1">
          <RouterLink
            v-for="link in navLinks"
            :key="link.path"
            :to="link.path"
            class="rounded-lg px-3 py-3 text-sm hover:bg-blue-50"
            @click="menuOpen = false"
          >
            {{ link.label }}
          </RouterLink>

          <template v-if="!isLoggedIn">
            <RouterLink
              to="/login"
              class="rounded-lg px-3 py-3 text-sm hover:bg-blue-50"
              @click="menuOpen = false"
            >
              Masuk
            </RouterLink>

            <RouterLink
              to="/register"
              class="rounded-lg bg-[#347bd0] px-3 py-3 text-center text-sm text-white"
              @click="menuOpen = false"
            >
              Daftar
            </RouterLink>
          </template>

          <template v-else>
            <div class="px-3 py-3 text-sm font-semibold text-[#263951]">
              Hai, {{ currentUser.name }}
            </div>

            <!-- Badge Status Mobile -->
            <div
              class="mx-3 mb-2 w-fit rounded-full px-3 py-1.5 text-xs font-bold tracking-wider"
              :class="isPremium ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'"
            >
              {{ isPremium ? 'PREMIUM ✨' : 'FREE' }}
            </div>

            <!-- Upgrade Mobile hanya untuk Free -->
            <RouterLink
              v-if="!isPremium"
              to="/premium"
              class="rounded-lg bg-[#347bd0] px-3 py-3 text-sm font-medium text-white"
              @click="menuOpen = false"
            >
              Upgrade Premium
            </RouterLink>

            <RouterLink
              to="/profile"
              class="rounded-lg px-3 py-3 text-sm text-[#347bd0] hover:bg-blue-50"
              @click="menuOpen = false"
            >
              Profil Saya
            </RouterLink>

            <button
              type="button"
              class="rounded-lg border border-[#347bd0] px-3 py-3 text-left text-sm text-[#347bd0]"
              @click="logout"
            >
              Keluar
            </button>
          </template>
        </div>
      </div>
    </header>

    <!-- KONTEN HALAMAN -->
    <main class="w-full">
      <RouterView />
    </main>

    <!-- FOOTER ADMIN -->
    <footer
      v-if="isAdminArea"
      class="w-full bg-gradient-to-b from-[#293f58] to-[#3478ba] text-white"
    >
      <div class="mx-auto flex w-full max-w-[1200px] flex-col items-center px-5 py-8 text-center">
        <RouterLink to="/admin/dashboard" aria-label="Dashboard Admin" class="inline-block">
          <img :src="tripmateLogo" alt="TripMate" class="h-[85px] w-[230px] object-contain" />
        </RouterLink>

        <p class="mt-2 text-sm font-medium text-blue-100">Administrator Panel</p>
      </div>

      <div
        class="mx-auto w-full max-w-[1200px] border-t border-white/20 px-5 py-5 text-center text-sm text-blue-100"
      >
        © 2026 TripMate. Hak cipta dilindungi.
      </div>
    </footer>

    <!-- FOOTER PENGGUNA -->
    <footer
      v-if="!isAdminArea"
      class="w-full bg-gradient-to-b from-[#293f58] to-[#3478ba] text-white"
    >
      <div
        class="mx-auto grid w-full max-w-[1280px] gap-8 px-6 py-10 md:grid-cols-2 lg:grid-cols-[2fr_0.8fr_1fr_1fr] lg:px-10"
      >
        <div class="lg:pr-8">
          <RouterLink to="/" aria-label="TripMate Beranda" class="inline-block">
            <img :src="tripmateLogo" alt="TripMate" class="h-[105px] w-[290px] object-contain" />
          </RouterLink>

          <p class="mt-3 max-w-sm text-base leading-relaxed text-blue-100">
            Rencanakan perjalananmu dengan mudah bersama TripMate.
          </p>
        </div>

        <!-- Jelajahi -->
        <div class="border-white/20 lg:border-l lg:pl-8">
          <h2 class="mb-3 font-semibold">Jelajahi</h2>

          <div class="flex flex-col items-start gap-2 text-sm text-blue-100">
            <RouterLink
              v-for="link in navLinks"
              :key="link.path"
              :to="link.path"
              class="hover:text-white"
            >
              {{ link.label }}
            </RouterLink>

            <RouterLink v-if="!isPremium" to="/premium" class="hover:text-white">
              Upgrade Premium
            </RouterLink>
          </div>
        </div>

        <!-- Hubungi Kami -->
        <div class="border-white/20 lg:border-l lg:pl-8">
          <h2 class="mb-3 font-semibold">Hubungi Kami</h2>

          <a
            href="https://mail.google.com/mail/?view=cm&fs=1&to=tripmate.official.id@gmail.com&su=Pertanyaan%20TripMate"
            target="_blank"
            rel="noopener noreferrer"
            class="text-sm text-blue-100 hover:text-white"
          >
            ✉ Email
          </a>

          <h3 class="mb-2 mt-4 font-semibold tracking-widest">Ikuti Kami</h3>

          <a
            href="https://www.instagram.com/tripmate.official_/"
            target="_blank"
            rel="noopener noreferrer"
            class="text-sm text-blue-100 hover:text-white"
          >
            ◎ Instagram
          </a>
        </div>

        <!-- Tentang -->
        <div class="border-white/20 lg:border-l lg:pl-8">
          <h2 class="mb-3 font-semibold">Tentang &amp; Bantuan</h2>

          <div class="flex flex-col gap-3 text-sm text-blue-100">
            <RouterLink to="/about" class="hover:text-white"> Tentang Kami </RouterLink>

            <RouterLink to="/help" class="hover:text-white"> Pusat Bantuan </RouterLink>
          </div>
        </div>
      </div>

      <div
        class="mx-auto w-full max-w-[1200px] border-t border-white/20 px-5 py-5 text-center text-sm text-blue-100"
      >
        © 2026 TripMate. Hak cipta dilindungi.
      </div>
    </footer>
  </div>
</template>
