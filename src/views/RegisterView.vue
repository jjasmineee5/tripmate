<!--
  ============================================================================
  FILE: src/views/RegisterView.vue (Halaman Daftar Akun — Route: /register)
  FUNGSI: Pendaftaran akun baru 2 langkah (isi data -> verifikasi kode OTP
          6 digit dari email) serta opsi cepat Daftar dengan Google.
  ============================================================================
-->
<script setup>
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'

const router = useRouter()
const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')
const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()

const googleButtonContainer = ref(null)
const isGoogleLoading = ref(false)
let googleInitTimer = null

const step = ref('form') // 'form' | 'verify'
const name = ref('')
const email = ref('')
const password = ref('')
const confirmPassword = ref('')
const showPassword = ref(false)
const showConfirmPassword = ref(false)
const otpCode = ref('')
const errorMessage = ref('')
const successMessage = ref('')
const isSubmitting = ref(false)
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
  initGoogleSignUp()
})

watch(step, async (newStep) => {
  if (newStep === 'form') {
    await nextTick()
    initGoogleSignUp()
  }
})

onUnmounted(() => {
  clearInterval(cooldownTimer)
  clearTimeout(googleInitTimer)
})

// Dipanggil otomatis setelah user memilih akun di pop-up Google Sign-Up
// Mengirim token Google ke POST /api/auth/google (langsung buat akun & login tanpa OTP manual)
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
      errorMessage.value = result.message || 'Gagal mendaftar dengan akun Google.'
      return
    }

    localStorage.setItem('tripmate-token', result.token)
    localStorage.setItem('tripmate-current-user', JSON.stringify(result.user))

    if (result.user?.role === 'admin') {
      await router.push('/admin/dashboard')
    } else {
      await router.push('/')
    }
  } catch (error) {
    console.error('Google register error:', error)
    errorMessage.value = 'Tidak dapat terhubung ke server. Silakan coba lagi.'
  } finally {
    isGoogleLoading.value = false
  }
}

function initGoogleSignUp(attempt = 0) {
  if (!GOOGLE_CLIENT_ID || step.value !== 'form') return
  clearTimeout(googleInitTimer)

  const container = googleButtonContainer.value
  if (!window.google?.accounts?.id || !container) {
    if (attempt < 20) {
      googleInitTimer = setTimeout(() => initGoogleSignUp(attempt + 1), 250)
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
    text: 'signup_with',
    shape: 'rectangular',
    width: Math.min(360, container.offsetWidth || 360),
    locale: 'id',
  })
}

function validateForm() {
  if (!name.value.trim() || !email.value.trim() || !password.value) {
    return 'Semua kolom wajib diisi.'
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
    return 'Masukkan alamat email yang valid.'
  }

  if (password.value.length < 8) {
    return 'Kata sandi minimal 8 karakter.'
  }

  if (password.value !== confirmPassword.value) {
    return 'Konfirmasi kata sandi tidak cocok.'
  }

  return ''
}

// Langkah 1 Registrasi Manual: mengirim nama, email, password ke POST /api/auth/register/request-otp
// agar backend mengirim kode verifikasi 6 digit ke email pengguna
async function requestOtp() {
  errorMessage.value = ''
  successMessage.value = ''

  if (isSubmitting.value) return

  const validationError = validateForm()
  if (validationError) {
    errorMessage.value = validationError
    return
  }

  isSubmitting.value = true

  try {
    const response = await fetch(`${API_ORIGIN}/api/auth/register/request-otp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: name.value.trim(),
        email: email.value.trim().toLowerCase(),
        password: password.value,
      }),
    })

    const result = await response.json().catch(() => ({}))

    if (!response.ok) {
      errorMessage.value = result.message || 'Gagal mengirim kode verifikasi ke email.'
      return
    }

    step.value = 'verify'
    otpCode.value = ''
    successMessage.value =
      result.message || `Kode verifikasi 6 digit telah dikirim ke ${email.value.trim().toLowerCase()}.`
    startCooldown(60)
  } catch (error) {
    console.error('Request register OTP error:', error)
    errorMessage.value = 'Tidak dapat terhubung ke server. Silakan coba lagi.'
  } finally {
    isSubmitting.value = false
  }
}

// Langkah 2 Registrasi Manual: memverifikasi kode OTP ke POST /api/auth/register
// Jika cocok, akun tersimpan di tabel pengguna dan user diarahkan ke halaman /login
async function verifyAndRegister() {
  errorMessage.value = ''
  successMessage.value = ''

  if (isSubmitting.value) return

  const cleanOtp = otpCode.value.replace(/\D/g, '').slice(0, 6)
  otpCode.value = cleanOtp

  if (!/^\d{6}$/.test(cleanOtp)) {
    errorMessage.value = 'Masukkan kode verifikasi 6 digit dari email kamu.'
    return
  }

  isSubmitting.value = true

  try {
    const response = await fetch(`${API_ORIGIN}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: name.value.trim(),
        email: email.value.trim().toLowerCase(),
        password: password.value,
        otp: cleanOtp,
      }),
    })

    const result = await response.json().catch(() => ({}))

    if (!response.ok) {
      errorMessage.value = result.message || 'Pendaftaran gagal. Periksa kode verifikasi kamu.'
      return
    }

    successMessage.value = 'Email terverifikasi dan pendaftaran berhasil! Silakan masuk.'
    await router.replace({ name: 'login', query: { registered: 'true' } })
  } catch (error) {
    console.error('Register error:', error)
    errorMessage.value = 'Tidak dapat terhubung ke server. Silakan coba lagi.'
  } finally {
    isSubmitting.value = false
  }
}

function backToForm() {
  step.value = 'form'
  otpCode.value = ''
  errorMessage.value = ''
  successMessage.value = ''
}
</script>

<template>
  <main class="flex min-h-[70vh] items-center justify-center bg-[#dceafa] px-5 py-12">
    <section class="w-full max-w-md rounded-3xl bg-[#f5f9ff] p-7 shadow-lg sm:p-9">
      <div class="mb-6 text-center">
        <p class="text-sm font-semibold uppercase tracking-[0.2em] text-[#347bd0]">
          Mulai Bersama TripMate
        </p>

        <h1 class="mt-3 text-3xl font-bold text-[#263951]">
          {{ step === 'form' ? 'Buat Akun' : 'Verifikasi Email' }}
        </h1>

        <p class="mt-2 text-sm text-slate-600">
          {{
            step === 'form'
              ? 'Daftar dengan email aktif untuk mulai merencanakan perjalananmu.'
              : 'Masukkan kode 6 digit yang telah dikirim ke alamat email kamu.'
          }}
        </p>
      </div>

      <!-- LANGKAH 1: FORM PENDAFTARAN -->
      <form v-if="step === 'form'" class="space-y-4" @submit.prevent="requestOtp">
        <label class="block">
          <span class="mb-2 block text-sm font-medium text-[#263951]"> Nama lengkap </span>

          <input
            v-model="name"
            type="text"
            autocomplete="name"
            required
            placeholder="Masukkan nama lengkap"
            class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
          />
        </label>

        <label class="block">
          <span class="mb-2 block text-sm font-medium text-[#263951]"> Email aktif </span>

          <input
            v-model="email"
            type="email"
            autocomplete="email"
            required
            placeholder="nama@gmail.com"
            class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
          />
          <span class="mt-1.5 block text-xs text-slate-500">
            Kode verifikasi akan dikirim ke email ini.
          </span>
        </label>

        <label class="block">
          <span class="mb-2 block text-sm font-medium text-[#263951]"> Kata sandi </span>

          <div class="relative">
            <input
              v-model="password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="new-password"
              minlength="8"
              required
              placeholder="Minimal 8 karakter"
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

        <label class="block">
          <span class="mb-2 block text-sm font-medium text-[#263951]"> Konfirmasi kata sandi </span>

          <div class="relative">
            <input
              v-model="confirmPassword"
              :type="showConfirmPassword ? 'text' : 'password'"
              autocomplete="new-password"
              minlength="8"
              required
              placeholder="Ulangi kata sandi"
              class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 pr-24 outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
            />
            <button
              type="button"
              class="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 hover:text-[#347bd0]"
              @click="showConfirmPassword = !showConfirmPassword"
            >
              {{ showConfirmPassword ? 'Sembunyikan' : 'Lihat' }}
            </button>
          </div>
        </label>

        <p v-if="errorMessage" class="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">
          {{ errorMessage }}
        </p>

        <button
          type="submit"
          :disabled="isSubmitting || isGoogleLoading"
          class="w-full rounded-xl bg-[#347bd0] px-5 py-3 font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {{ isSubmitting ? 'Mengirim kode verifikasi...' : 'Kirim Kode Verifikasi' }}
        </button>

        <!-- DAFTAR DENGAN GOOGLE -->
        <div v-if="GOOGLE_CLIENT_ID" class="pt-1">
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
      </form>

      <!-- LANGKAH 2: VERIFIKASI KODE OTP EMAIL -->
      <form v-else class="space-y-4" @submit.prevent="verifyAndRegister">
        <div class="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-[#263951]">
          <p class="font-semibold">Kode dikirim ke:</p>
          <p class="mt-0.5 break-all font-bold text-[#347bd0]">{{ email.trim().toLowerCase() }}</p>
          <p class="mt-1 text-xs text-slate-600">
            Periksa kotak masuk atau folder Spam. Kode berlaku selama 10 menit.
          </p>
        </div>

        <label class="block">
          <span class="mb-2 block text-sm font-medium text-[#263951]">
            Kode Verifikasi (6 Digit)
          </span>

          <input
            v-model="otpCode"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="6"
            required
            placeholder="000000"
            class="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-center text-2xl font-bold tracking-[0.4em] text-[#263951] outline-none focus:border-[#347bd0] focus:ring-2 focus:ring-blue-100"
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
          {{ isSubmitting ? 'Memverifikasi...' : 'Verifikasi & Daftar Sekarang' }}
        </button>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
          <button
            type="button"
            class="font-medium text-slate-600 hover:text-[#263951] hover:underline"
            @click="backToForm"
          >
            ← Ubah email / data
          </button>

          <button
            type="button"
            :disabled="isSubmitting || resendCooldown > 0"
            class="font-semibold text-[#347bd0] hover:underline disabled:cursor-not-allowed disabled:text-slate-400"
            @click="requestOtp"
          >
            {{ resendCooldown > 0 ? `Kirim ulang (${resendCooldown} dtk)` : 'Kirim ulang kode' }}
          </button>
        </div>
      </form>

      <p class="mt-6 text-center text-sm text-slate-600">
        Sudah punya akun?

        <RouterLink to="/login" class="font-semibold text-[#347bd0] hover:underline">
          Masuk
        </RouterLink>
      </p>
    </section>
  </main>
</template>
