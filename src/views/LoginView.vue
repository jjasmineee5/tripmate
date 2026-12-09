<!--
  ============================================================================
  FILE: src/views/LoginView.vue (Halaman Masuk & Lupa Kata Sandi — Route: /login)
  FUNGSI: Form login email + kata sandi, tombol Masuk dengan Google, serta
          alur 2 langkah Lupa Kata Sandi menggunakan kode OTP 6 digit via email.
  ============================================================================
-->
<script setup>
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

const router = useRouter()
const route = useRoute()
const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')
const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()

const googleButtonContainer = ref(null)
const isGoogleLoading = ref(false)
let googleInitTimer = null

const mode = ref('login') // 'login' | 'forgot'
const forgotStep = ref('email') // 'email' | 'reset'

const email = ref('')
const password = ref('')
const showPassword = ref(false)
const errorMessage = ref('')
const successMessage = ref('')
const isSubmitting = ref(false)

// State lupa kata sandi
const resetEmail = ref('')
const resetOtp = ref('')
const newPassword = ref('')
const confirmNewPassword = ref('')
const resendCooldown = ref(0)
let cooldownTimer = null

function startCooldown(seconds = 60) {
  clearInterval(cooldownTimer)
  resendCooldown.value = seconds
  cooldownTimer = setInterval(() => {
    if (resendCooldown.value <= 1) {
      resendCooldown.value = 0
      clearInterval(cooldownTimer)
      cooldownTimer = null
    } else {
      resendCooldown.value -= 1
    }
  }, 1000)
}

onMounted(() => {
  if (route.query.registered === 'true') {
    successMessage.value = 'Email terverifikasi dan pendaftaran berhasil! Silakan masuk.'
  }

  initGoogleSignIn()
})

watch(mode, async (newMode) => {
  if (newMode === 'login') {
    await nextTick()
    initGoogleSignIn()
  }
})

onUnmounted(() => {
  clearInterval(cooldownTimer)
  clearTimeout(googleInitTimer)
})

// Dipanggil otomatis setelah user memilih akun di pop-up Google Sign-In
// Mengirim ID Token Google ke backend POST /api/auth/google untuk diverifikasi & dapat JWT TripMate
async function handleGoogleCredential(response) {
  if (!response?.credential || isGoogleLoading.value || isSubmitting.value) return

  errorMessage.value = ''
  successMessage.value = ''
  isGoogleLoading.value = true

  try {
    const res = await fetch(`${API_ORIGIN}/api/auth/google`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ credential: response.credential }),
    })

    const result = await res.json().catch(() => ({}))

    if (!res.ok) {
      errorMessage.value = result.message || 'Gagal masuk dengan akun Google.'
      return
    }

    localStorage.setItem('tripmate-token', result.token)
    localStorage.setItem('tripmate-current-user', JSON.stringify(result.user))

    if (result.user?.role === 'admin') {
      await router.push('/admin/dashboard')
    } else {
      const redirect = router.currentRoute.value.query.redirect
      if (
        typeof redirect === 'string' &&
        redirect.startsWith('/') &&
        !redirect.startsWith('//') &&
        !redirect.startsWith('/admin')
      ) {
        await router.push(redirect)
      } else {
        await router.push('/')
      }
    }
  } catch (error) {
    console.error('Google login error:', error)
    errorMessage.value = 'Tidak dapat terhubung ke server. Silakan coba lagi.'
  } finally {
    isGoogleLoading.value = false
  }
}

// Merender tombol resmi "Masuk dengan Google" ke elemen <div ref="googleButtonContainer">
function initGoogleSignIn(attempt = 0) {
  if (!GOOGLE_CLIENT_ID || mode.value !== 'login') return
  clearTimeout(googleInitTimer)

  const container = googleButtonContainer.value
  if (!window.google?.accounts?.id || !container) {
    if (attempt < 20) {
      googleInitTimer = setTimeout(() => initGoogleSignIn(attempt + 1), 250)
    }
    return
  }

  container.innerHTML = ''
  window.google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: handleGoogleCredential,
  })
  window.google.accounts.id.renderButton(container, {
    theme: 'outline',
    size: 'large',
    text: 'signin_with',
    shape: 'rectangular',
    width: Math.min(360, container.offsetWidth || 360),
    locale: 'id',
  })
}

function openForgotMode() {
  mode.value = 'forgot'
  forgotStep.value = 'email'
  resetEmail.value = email.value.trim()
  resetOtp.value = ''
  newPassword.value = ''
  confirmNewPassword.value = ''
  errorMessage.value = ''
  successMessage.value = ''
}

function backToLogin() {
  mode.value = 'login'
  forgotStep.value = 'email'
  errorMessage.value = ''
}

// Tombol "Masuk" (Login Manual): mengirim email & password ke POST /api/auth/login
// Jika sukses, menyimpan JWT + data user ke localStorage lalu redirect sesuai role (admin/pengguna)
async function login() {
  errorMessage.value = ''
  successMessage.value = ''

  if (isSubmitting.value) return

  isSubmitting.value = true

  try {
    const response = await fetch(`${API_ORIGIN}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: email.value.trim().toLowerCase(),
        password: password.value,
      }),
    })

    const result = await response.json()

    if (!response.ok) {
      errorMessage.value = result.message || 'Email atau kata sandi salah.'
      return
    }

    // Simpan token dan informasi akun
    localStorage.setItem('tripmate-token', result.token)
    localStorage.setItem('tripmate-current-user', JSON.stringify(result.user))

    // Arahkan berdasarkan role akun
    if (result.user?.role === 'admin') {
      await router.push('/admin/dashboard')
    } else if (result.user?.role === 'pengguna') {
      const redirect = router.currentRoute.value.query.redirect

      if (
        typeof redirect === 'string' &&
        redirect.startsWith('/') &&
        !redirect.startsWith('//') &&
        !redirect.startsWith('/admin')
      ) {
        await router.push(redirect)
      } else {
        await router.push('/')
      }
    } else {
      localStorage.removeItem('tripmate-token')
      localStorage.removeItem('tripmate-current-user')
      errorMessage.value = 'Role akun tidak dikenali.'
    }
  } catch (error) {
    console.error('Login error:', error)
    errorMessage.value = 'Tidak dapat terhubung ke server. Silakan coba lagi.'
  } finally {
    isSubmitting.value = false
  }
}

// Langkah 1 Lupa Kata Sandi: mengirim email ke POST /api/auth/forgot-password/request-otp
// agar backend mengirim kode OTP reset 6 digit ke inbox email pengguna
async function requestResetOtp() {
  errorMessage.value = ''
  successMessage.value = ''

  if (isSubmitting.value) return

  const cleanEmail = resetEmail.value.trim().toLowerCase()
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    errorMessage.value = 'Masukkan alamat email terdaftar yang valid.'
    return
  }

  isSubmitting.value = true

  try {
    const response = await fetch(`${API_ORIGIN}/api/auth/forgot-password/request-otp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: cleanEmail }),
    })

    const result = await response.json().catch(() => ({}))

    if (!response.ok) {
      errorMessage.value = result.message || 'Gagal mengirim kode reset kata sandi.'
      return
    }

    forgotStep.value = 'reset'
    resetOtp.value = ''
    successMessage.value =
      result.message || `Kode reset 6 digit telah dikirim ke ${cleanEmail}.`
    startCooldown(60)
  } catch (error) {
    console.error('Request reset OTP error:', error)
    errorMessage.value = 'Tidak dapat terhubung ke server. Silakan coba lagi.'
  } finally {
    isSubmitting.value = false
  }
}

// Langkah 2 Lupa Kata Sandi: mengirim OTP + password baru ke POST /api/auth/forgot-password/reset
async function submitPasswordReset() {
  errorMessage.value = ''
  successMessage.value = ''

  if (isSubmitting.value) return

  const cleanOtp = resetOtp.value.replace(/\D/g, '').slice(0, 6)
  resetOtp.value = cleanOtp

  if (!/^\d{6}$/.test(cleanOtp)) {
    errorMessage.value = 'Masukkan kode reset 6 digit dari email kamu.'
    return
  }

  if (newPassword.value.length < 8) {
    errorMessage.value = 'Kata sandi baru minimal 8 karakter.'
    return
  }

  if (newPassword.value !== confirmNewPassword.value) {
    errorMessage.value = 'Konfirmasi kata sandi baru tidak cocok.'
    return
  }

  isSubmitting.value = true

  try {
    const cleanEmail = resetEmail.value.trim().toLowerCase()
    const response = await fetch(`${API_ORIGIN}/api/auth/forgot-password/reset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: cleanEmail,
        otp: cleanOtp,
        newPassword: newPassword.value,
      }),
    })

    const result = await response.json().catch(() => ({}))

    if (!response.ok) {
      errorMessage.value = result.message || 'Gagal mengatur ulang kata sandi.'
      return
    }

    email.value = cleanEmail
    password.value = ''
    mode.value = 'login'
    forgotStep.value = 'email'
    successMessage.value =
      result.message || 'Kata sandi berhasil diperbarui! Silakan masuk dengan kata sandi baru.'
  } catch (error) {
    console.error('Reset password error:', error)
    errorMessage.value = 'Tidak dapat terhubung ke server. Silakan coba lagi.'
  } finally {
    isSubmitting.value = false
  }
}
</script>

<template>
  <main class="flex min-h-[70vh] items-center justify-center bg-[#dceafa] px-5 py-12">
    <section class="w-full max-w-md rounded-3xl bg-[#f5f9ff] p-7 shadow-lg sm:p-9">
      <!-- HEADER LOGIN -->
      <template v-if="mode === 'login'">
        <div class="mb-6 text-center">
          <p class="text-sm font-semibold uppercase tracking-[0.2em] text-[#347bd0]">
            Selamat Datang Kembali
          </p>

          <h1 class="mt-3 text-3xl font-bold text-[#263951]">Masuk ke TripMate</h1>

          <p class="mt-2 text-sm text-slate-600">Masuk untuk melanjutkan rencana perjalananmu.</p>
        </div>

        <form class="space-y-4" @submit.prevent="login">
          <label class="block">
            <span class="mb-2 block text-sm font-medium text-[#263951]">Email</span>

            <input
              v-model="email"
              type="email"
              autocomplete="email"
              required
              placeholder="nama@email.com"
              class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
            />
          </label>

          <label class="block">
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="text-sm font-medium text-[#263951]">Kata sandi</span>
              <button
                type="button"
                class="text-xs font-semibold text-[#347bd0] hover:underline"
                @click="openForgotMode"
              >
                Lupa kata sandi?
              </button>
            </div>

            <div class="relative">
              <input
                v-model="password"
                :type="showPassword ? 'text' : 'password'"
                autocomplete="current-password"
                required
                placeholder="Masukkan kata sandi"
                class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 pr-24 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
              />
              <button
                type="button"
                class="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 hover:text-[#347bd0]"
                @click="showPassword = !showPassword"
              >
                {{ showPassword ? 'Sembunyikan' : 'Lihat' }}
              </button>
            </div>
          </label>

          <p v-if="errorMessage" class="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
            {{ errorMessage }}
          </p>

          <p
            v-if="successMessage"
            class="rounded-lg bg-green-50 p-3 text-sm text-green-700"
            role="status"
          >
            {{ successMessage }}
          </p>

          <button
            type="submit"
            :disabled="isSubmitting || isGoogleLoading"
            class="w-full rounded-xl bg-[#347bd0] px-5 py-3 font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {{ isSubmitting ? 'Memproses...' : 'Masuk' }}
          </button>
        </form>

        <!-- LOGIN DENGAN GOOGLE -->
        <div v-if="GOOGLE_CLIENT_ID" class="mt-5">
          <div class="relative flex items-center py-2">
            <div class="flex-grow border-t border-slate-200"></div>
            <span class="mx-3 shrink-0 text-xs font-medium text-slate-400">atau</span>
            <div class="flex-grow border-t border-slate-200"></div>
          </div>

          <div
            ref="googleButtonContainer"
            class="mt-2 flex min-h-[44px] w-full items-center justify-center"
          ></div>

          <p v-if="isGoogleLoading" class="mt-2 text-center text-xs text-slate-500">
            Memverifikasi akun Google...
          </p>
        </div>

        <p class="mt-6 text-center text-sm text-slate-600">
          Belum punya akun?

          <RouterLink to="/register" class="font-semibold text-[#347bd0] hover:underline">
            Daftar
          </RouterLink>
        </p>
      </template>

      <!-- MODE LUPA KATA SANDI -->
      <template v-else>
        <div class="mb-6 text-center">
          <p class="text-sm font-semibold uppercase tracking-[0.2em] text-[#347bd0]">
            Pemulihan Akun
          </p>

          <h1 class="mt-3 text-3xl font-bold text-[#263951]">Reset Kata Sandi</h1>

          <p class="mt-2 text-sm text-slate-600">
            {{
              forgotStep === 'email'
                ? 'Masukkan email terdaftar kamu untuk menerima kode reset kata sandi.'
                : 'Masukkan kode 6 digit dari email kamu dan buat kata sandi baru.'
            }}
          </p>
        </div>

        <!-- LANGKAH 1: MASUKKAN EMAIL -->
        <form v-if="forgotStep === 'email'" class="space-y-4" @submit.prevent="requestResetOtp">
          <label class="block">
            <span class="mb-2 block text-sm font-medium text-[#263951]">Email terdaftar</span>

            <input
              v-model="resetEmail"
              type="email"
              autocomplete="email"
              required
              placeholder="nama@gmail.com"
              class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
            />
          </label>

          <p v-if="errorMessage" class="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
            {{ errorMessage }}
          </p>

          <button
            type="submit"
            :disabled="isSubmitting"
            class="w-full rounded-xl bg-[#347bd0] px-5 py-3 font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {{ isSubmitting ? 'Mengirim kode reset...' : 'Kirim Kode Reset ke Email' }}
          </button>
        </form>

        <!-- LANGKAH 2: MASUKKAN OTP & KATA SANDI BARU -->
        <form v-else class="space-y-4" @submit.prevent="submitPasswordReset">
          <div class="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-[#263951]">
            <p class="font-semibold">Kode reset dikirim ke:</p>
            <p class="mt-0.5 break-all font-bold text-[#347bd0]">
              {{ resetEmail.trim().toLowerCase() }}
            </p>
            <p class="mt-1 text-xs text-slate-600">
              Periksa kotak masuk atau folder Spam. Kode berlaku selama 15 menit.
            </p>
          </div>

          <label class="block">
            <span class="mb-2 block text-sm font-medium text-[#263951]">
              Kode Reset (6 Digit)
            </span>

            <input
              v-model="resetOtp"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              required
              placeholder="000000"
              class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-center text-2xl font-bold tracking-[0.4em] text-[#263951] outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
            />
          </label>

          <label class="block">
            <span class="mb-2 block text-sm font-medium text-[#263951]">Kata sandi baru</span>

            <input
              v-model="newPassword"
              type="password"
              autocomplete="new-password"
              minlength="8"
              required
              placeholder="Minimal 8 karakter"
              class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
            />
          </label>

          <label class="block">
            <span class="mb-2 block text-sm font-medium text-[#263951]">
              Konfirmasi kata sandi baru
            </span>

            <input
              v-model="confirmNewPassword"
              type="password"
              autocomplete="new-password"
              minlength="8"
              required
              placeholder="Ulangi kata sandi baru"
              class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
            />
          </label>

          <p v-if="errorMessage" class="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
            {{ errorMessage }}
          </p>

          <p
            v-if="successMessage"
            class="rounded-lg bg-green-50 p-3 text-sm text-green-700"
            role="status"
          >
            {{ successMessage }}
          </p>

          <button
            type="submit"
            :disabled="isSubmitting"
            class="w-full rounded-xl bg-[#347bd0] px-5 py-3 font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {{ isSubmitting ? 'Menyimpan...' : 'Simpan Kata Sandi Baru' }}
          </button>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
            <button
              type="button"
              class="font-medium text-slate-600 hover:text-[#263951] hover:underline"
              @click="forgotStep = 'email'"
            >
              ← Ganti email
            </button>

            <button
              type="button"
              :disabled="isSubmitting || resendCooldown > 0"
              class="font-semibold text-[#347bd0] hover:underline disabled:cursor-not-allowed disabled:text-slate-400"
              @click="requestResetOtp"
            >
              {{ resendCooldown > 0 ? `Kirim ulang (${resendCooldown} dtk)` : 'Kirim ulang kode' }}
            </button>
          </div>
        </form>

        <p class="mt-6 text-center text-sm text-slate-600">
          <button
            type="button"
            class="font-semibold text-[#347bd0] hover:underline"
            @click="backToLogin"
          >
            ← Kembali ke halaman Masuk
          </button>
        </p>
      </template>
    </section>
  </main>
</template>
