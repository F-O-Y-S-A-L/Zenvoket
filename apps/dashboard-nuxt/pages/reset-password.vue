<template>
  <div class="min-h-screen bg-[#0B1120] text-slate-100 flex items-center justify-center p-6">
    <div class="w-full max-w-md rounded-xl border border-slate-800 bg-[#131C2E] p-6 space-y-5">
      <div>
        <h1 class="text-xl font-bold text-white">Choose a new password</h1>
        <p class="text-xs text-slate-400 mt-1">
          Set a strong replacement password for your Zenvoket account.
        </p>
      </div>

      <div
        v-if="!hasValidToken && !successMessage"
        class="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300 space-y-2"
      >
        <p>Reset token is missing or invalid. Please open the link from your password reset email.</p>
        <NuxtLink to="/forgot-password" class="inline-block text-indigo-400 hover:underline">
          Request a new password reset link
        </NuxtLink>
      </div>

      <form @submit.prevent="submit" class="space-y-4">
        <div>
          <label for="new-password" class="block text-xs text-slate-300 mb-1">New Password</label>
          <div class="relative">
            <input
              id="new-password"
              v-model="newPassword"
              :type="showPassword ? 'text' : 'password'"
              :disabled="!hasValidToken || Boolean(successMessage)"
              required
              placeholder="Min 8 chars, upper, lower & digit"
              class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 pr-14 text-sm text-white disabled:opacity-50"
            />
            <button
              type="button"
              @click="showPassword = !showPassword"
              class="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-white"
            >
              {{ showPassword ? 'Hide' : 'Show' }}
            </button>
          </div>
          <p v-if="strengthLabel" class="mt-1 text-[11px] text-slate-400">
            Strength: <span class="font-semibold text-white">{{ strengthLabel }}</span>
          </p>
        </div>

        <div>
          <label for="confirm-password" class="block text-xs text-slate-300 mb-1">Confirm New Password</label>
          <div class="relative">
            <input
              id="confirm-password"
              v-model="confirmPassword"
              :type="showConfirmPassword ? 'text' : 'password'"
              :disabled="!hasValidToken || Boolean(successMessage)"
              required
              placeholder="Re-enter your new password"
              class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 pr-14 text-sm text-white disabled:opacity-50"
            />
            <button
              type="button"
              @click="showConfirmPassword = !showConfirmPassword"
              class="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-white"
            >
              {{ showConfirmPassword ? 'Hide' : 'Show' }}
            </button>
          </div>
          <p
            v-if="confirmPassword.length > 0"
            class="mt-1 text-[11px]"
            :class="newPassword === confirmPassword ? 'text-emerald-400' : 'text-rose-400'"
          >
            {{ newPassword === confirmPassword ? 'Passwords match' : 'Passwords do not match' }}
          </p>
        </div>

        <p v-if="error" class="text-xs text-rose-400">{{ error }}</p>

        <div
          v-if="successMessage"
          class="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-300"
        >
          {{ successMessage }}
        </div>

        <button
          type="submit"
          :disabled="busy || !formValid"
          class="w-full px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold disabled:opacity-50"
        >
          {{ busy ? 'Updating...' : 'Reset Password' }}
        </button>
      </form>

      <div class="text-xs">
        <NuxtLink to="/login" class="text-indigo-400 hover:underline">
          Back to sign in
        </NuxtLink>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { usezenvoketApi } from "../composables/useApi";
import { ref, watch, onMounted } from "vue";
definePageMeta({ layout: false });

const api = usezenvoketApi();
const route = useRoute();
const router = useRouter();

const token = ref('');
const newPassword = ref('');
const confirmPassword = ref('');
const showPassword = ref(false);
const showConfirmPassword = ref(false);
const busy = ref(false);
const error = ref<string | null>(null);
const successMessage = ref<string | null>(null);

let redirectTimer: ReturnType<typeof setTimeout> | null = null;

onMounted(() => {
  const qToken = typeof route.query.token === 'string' ? route.query.token.trim() : '';
  if (qToken) {
    token.value = qToken;
    void router.replace({ query: {} });
  }
});

onUnmounted(() => {
  if (redirectTimer) clearTimeout(redirectTimer);
});

const hasValidToken = computed(() => token.value.trim().length >= 10);

const coreChecksPassed = computed(() => {
  const p = newPassword.value;
  return (
    Number(p.length >= 8) +
    Number(/[A-Z]/.test(p)) +
    Number(/[a-z]/.test(p)) +
    Number(/[0-9]/.test(p))
  );
});

const strengthLabel = computed(() => {
  if (!newPassword.value) return '';
  if (coreChecksPassed.value < 3) return 'Weak';
  if (coreChecksPassed.value < 4) return 'Fair';
  return newPassword.value.length >= 12 || /[^A-Za-z0-9]/.test(newPassword.value) ? 'Strong' : 'Good';
});

const formValid = computed(
  () =>
    hasValidToken.value &&
    coreChecksPassed.value === 4 &&
    newPassword.value === confirmPassword.value &&
    !successMessage.value
);

async function submit() {
  error.value = null;
  if (!hasValidToken.value) {
    error.value = 'Reset token is missing or invalid.';
    return;
  }
  if (newPassword.value !== confirmPassword.value) {
    error.value = 'Passwords do not match.';
    return;
  }
  busy.value = true;
  try {
    const res = await api<{ ok: boolean; message?: string }>('/auth/reset-password', {
      method: 'POST',
      body: {
        token: token.value.trim(),
        newPassword: newPassword.value,
        confirmPassword: confirmPassword.value,
      },
      skipAuthRetry: true,
    });
    token.value = '';
    newPassword.value = '';
    confirmPassword.value = '';
    successMessage.value = res.message || 'Password updated. Redirecting to login...';
    redirectTimer = setTimeout(() => {
      void router.push('/login');
    }, 1200);
  } catch (err: unknown) {
    const fetchErr = err as { data?: { message?: string }; message?: string };
    error.value = fetchErr.data?.message || fetchErr.message || 'Unable to reset password.';
  } finally {
    busy.value = false;
  }
}
</script>
