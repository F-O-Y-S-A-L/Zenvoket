<template>
  <div class="min-h-screen bg-[#0B1120] text-slate-100 flex items-center justify-center p-6">
    <div class="w-full max-w-md rounded-xl border border-slate-800 bg-[#131C2E] p-6 space-y-5">
      <div>
        <h1 class="text-xl font-bold text-white">
          {{
            mode === 'login'
              ? 'Sign in to Zenvoket'
              : mode === 'register'
                ? 'Create Zenvoket Account'
                : 'Verify Your Email'
          }}
        </h1>
        <p class="text-xs text-slate-400 mt-1">
          {{
            mode === 'verify-otp'
              ? `Enter the 6-digit code sent to ${email}`
              : 'Manage endpoints, outbox delivery telemetry, and signing keys.'
          }}
        </p>
      </div>

      <div v-if="mode === 'login' || mode === 'register'" class="space-y-3">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            :disabled="busy || oauthBusy !== null"
            @click="startOAuth('google')"
            class="flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#0B1120] hover:bg-slate-800/80 px-3 py-2.5 text-xs font-semibold text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>
              {{
                oauthBusy === 'google'
                  ? 'Connecting...'
                  : mode === 'register'
                    ? 'Sign up with Google'
                    : 'Continue with Google'
              }}
            </span>
          </button>

          <button
            type="button"
            :disabled="busy || oauthBusy !== null"
            @click="startOAuth('github')"
            class="flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#0B1120] hover:bg-slate-800/80 px-3 py-2.5 text-xs font-semibold text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <svg class="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12Z"
              />
            </svg>
            <span>
              {{
                oauthBusy === 'github'
                  ? 'Connecting...'
                  : mode === 'register'
                    ? 'Sign up with GitHub'
                    : 'Continue with GitHub'
              }}
            </span>
          </button>
        </div>

        <div class="relative flex items-center py-1">
          <div class="grow border-t border-slate-800" />
          <span class="mx-3 shrink text-[11px] uppercase tracking-wider text-slate-500">
            or continue with email
          </span>
          <div class="grow border-t border-slate-800" />
        </div>
      </div>

      <form @submit.prevent="submit" class="space-y-4">
        <template v-if="mode === 'verify-otp'">
          <div class="flex items-center justify-between text-xs">
            <label class="text-slate-300">6-digit verification code</label>
            <span class="font-mono text-slate-400">
              {{ expiryRemainingSeconds > 0 ? `Expires in ${formatCountdown(expiryRemainingSeconds)}` : 'Expired' }}
            </span>
          </div>
          <input
            v-model="otp"
            type="text"
            inputmode="numeric"
            maxlength="6"
            pattern="[0-9]{6}"
            required
            placeholder="000000"
            class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2.5 text-center text-lg font-mono tracking-[0.4em] text-white"
          />
          <div class="flex items-center justify-between text-xs">
            <button type="button" @click="mode = 'register'" class="text-slate-400 hover:underline">
              Use different email
            </button>
            <button
              type="button"
              :disabled="resendCooldownSeconds > 0 || busy"
              @click="resend"
              class="text-indigo-400 hover:underline disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {{ resendCooldownSeconds > 0 ? `Resend in ${resendCooldownSeconds}s` : 'Resend code' }}
            </button>
          </div>
        </template>

        <template v-else>
          <div v-if="mode === 'register'">
            <label class="block text-xs text-slate-300 mb-1">Full Name</label>
            <input v-model="name" type="text" required class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm text-white" />
          </div>
          <div>
            <label class="block text-xs text-slate-300 mb-1">Email</label>
            <input v-model="email" type="email" required class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm text-white" />
          </div>
          <div>
            <label class="block text-xs text-slate-300 mb-1">Password</label>
            <input v-model="password" autocomplete="new-password" type="password" required class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm text-white" />
          </div>
        </template>

        <p v-if="error" class="text-xs text-rose-400">{{ error }}</p>
        <div
          v-if="mode === 'verify-otp'"
          class="rounded-lg border border-slate-800 bg-[#0B1120] px-3 py-2.5 text-center text-xs text-slate-400"
        >
          {{ busy ? 'Verifying code & creating workspace...' : 'Verification runs automatically once all 6 digits are entered.' }}
        </div>
        <button
          v-else
          type="submit"
          :disabled="busy || oauthBusy !== null"
          class="w-full px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold disabled:opacity-50"
        >
          {{
            busy
              ? 'Submitting...'
              : mode === 'login'
                ? 'Sign In'
                : 'Continue & Send Code'
          }}
        </button>
      </form>

      <div class="flex items-center justify-between gap-2 text-xs">
        <button
          type="button"
          @click="toggleMode"
          class="text-indigo-400 hover:underline"
        >
          {{ mode === 'login' ? 'Need an account? Register' : 'Already registered? Sign in' }}
        </button>
        <NuxtLink
          v-if="mode === 'login'"
          to="/forgot-password"
          class="text-indigo-400 hover:underline"
        >
          Forgot password?
        </NuxtLink>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { usezenvoketApi } from "../composables/useApi";
import { ref, watch, onMounted } from "vue";
import { useAuthStore } from "../stores/auth";
definePageMeta({ layout: false });

type OAuthProvider = 'google' | 'github';

interface OAuthPostMessage {
  type?: string;
  ok?: boolean;
  provider?: OAuthProvider;
  exchangeCode?: string;
  error?: string;
}

const api = usezenvoketApi();
const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const runtimeConfig = useRuntimeConfig();

const initialMode = route.query.mode === 'register' ? 'register' : 'login';
const mode = ref<'login' | 'register' | 'verify-otp'>(initialMode);
const name = ref('');
const email = ref('');
const password = ref('');
const otp = ref('');
const expiresAt = ref<string | null>(null);
const resendAvailableAt = ref<string | null>(null);
const nowMs = ref(Date.now());
const error = ref<string | null>(null);
const busy = ref(false);
const oauthBusy = ref<OAuthProvider | null>(null);
const lastAttemptedOtp = ref<string | null>(null);

let ticker: ReturnType<typeof setInterval> | null = null;
let popupWatcher: ReturnType<typeof setInterval> | null = null;
let oauthPopup: Window | null = null;
let oauthCompleted = false;

function extractErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const fetchErr = err as { data?: { message?: string }; message?: string };
    if (typeof fetchErr.data?.message === 'string' && fetchErr.data.message) {
      return fetchErr.data.message;
    }
    if (typeof fetchErr.message === 'string' && fetchErr.message) {
      return fetchErr.message;
    }
  }
  return fallback;
}

function isAllowedOAuthOrigin(origin: string): boolean {
  if (origin === window.location.origin) return true;
  try {
    const normalized = new URL(origin).origin;
    const apiBase = String(runtimeConfig.public.apiBase || '');
    if (apiBase.startsWith('http://') || apiBase.startsWith('https://')) {
      if (new URL(apiBase).origin === normalized) return true;
    }
    const configuredTrusted = String(
      (runtimeConfig.public as Record<string, unknown>).trustedOAuthOrigins || ''
    )
      .split(',')
      .map((entry) => entry.trim().replace(/\/+$/, ''))
      .filter((entry) => Boolean(entry) && !entry.includes('*'));
    return configuredTrusted.includes(normalized);
  } catch {
    return false;
  }
}

function stopPopupWatcher() {
  if (popupWatcher) {
    clearInterval(popupWatcher);
    popupWatcher = null;
  }
}

async function completeOAuthExchange(exchangeCode: string) {
  oauthCompleted = true;
  stopPopupWatcher();
  error.value = null;
  busy.value = true;
  try {
    const res = await api<{
      accessToken: string;
      user: { id: string; email: string; name: string };
      workspaces?: Array<{ id: string; name: string; slug: string; role: string }>;
      defaultWorkspace?: { id: string; name: string; slug: string; role: string };
    }>('/auth/oauth/exchange', {
      method: 'POST',
      body: { exchangeCode },
      skipAuthRetry: true,
    });
    auth.setSession(res.accessToken, res.user);
    if (res.workspaces?.length) auth.setWorkspaces(res.workspaces);
    else if (res.defaultWorkspace) auth.setWorkspaces([res.defaultWorkspace]);
    await router.push('/dashboard');
  } catch (err: unknown) {
    error.value = extractErrorMessage(err, 'Failed to finalize OAuth sign-in.');
  } finally {
    busy.value = false;
    oauthBusy.value = null;
  }
}

function onOAuthMessage(event: MessageEvent<OAuthPostMessage & { purpose?: string }>) {
  if (!isAllowedOAuthOrigin(event.origin)) return;
  if (oauthPopup && event.source !== oauthPopup) return;
  const payload = event.data;
  if (!payload || payload.type !== 'Zenvoket_OAUTH_RESULT') return;
  if (payload.purpose === 'delete_reauth') return;

  oauthCompleted = true;
  stopPopupWatcher();

  if (!payload.ok || !payload.exchangeCode) {
    oauthBusy.value = null;
    error.value = payload.error || 'OAuth authentication failed.';
    return;
  }
  void completeOAuthExchange(payload.exchangeCode);
}

async function startOAuth(provider: OAuthProvider) {
  error.value = null;
  oauthCompleted = false;
  oauthBusy.value = provider;
  stopPopupWatcher();

  const popup = window.open(
    'about:blank',
    'zenvoket_oauth',
    'width=520,height=640,scrollbars=yes,resizable=yes'
  );
  oauthPopup = popup;
  if (!popup) {
    oauthBusy.value = null;
    error.value = 'Popup was blocked by your browser. Please allow popups and try again.';
    return;
  }

  try {
    const res = await api<{ url: string; provider: OAuthProvider; redirectUri: string }>(
      `/auth/oauth/${provider}/url?origin=${encodeURIComponent(window.location.origin)}`,
      { skipAuthRetry: true }
    );
    popup.location.href = res.url;
    popupWatcher = setInterval(() => {
      try {
        if (popup.closed) {
          stopPopupWatcher();
          if (!oauthCompleted) {
            oauthBusy.value = null;
          }
        }
      } catch {
        stopPopupWatcher();
      }
    }, 400);
  } catch (err: unknown) {
    try {
      popup.close();
    } catch {
      // ignore close errors
    }
    oauthBusy.value = null;
    error.value = extractErrorMessage(err, `Unable to start ${provider === 'google' ? 'Google' : 'GitHub'} sign-in.`);
  }
}

onMounted(() => {
  ticker = setInterval(() => {
    nowMs.value = Date.now();
  }, 1000);
  window.addEventListener('message', onOAuthMessage);

  const queryCode = typeof route.query.oauth_code === 'string' ? route.query.oauth_code : '';
  const queryError = typeof route.query.oauth_error === 'string' ? route.query.oauth_error : '';
  if (queryError) {
    error.value = queryError;
    void router.replace({ query: {} });
  } else if (queryCode) {
    oauthBusy.value = route.query.oauth_provider === 'github' ? 'github' : 'google';
    void router.replace({ query: {} });
    void completeOAuthExchange(queryCode);
  }
});

onUnmounted(() => {
  if (ticker) clearInterval(ticker);
  stopPopupWatcher();
  window.removeEventListener('message', onOAuthMessage);
});

function toggleMode() {
  error.value = null;
  mode.value = mode.value === 'login' ? 'register' : 'login';
}

const expiryRemainingSeconds = computed(() =>
  expiresAt.value ? Math.max(0, Math.ceil((Date.parse(expiresAt.value) - nowMs.value) / 1000)) : 0
);
const resendCooldownSeconds = computed(() =>
  resendAvailableAt.value
    ? Math.max(0, Math.ceil((Date.parse(resendAvailableAt.value) - nowMs.value) / 1000))
    : 0
);

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function verifyOtpAutomatically(code: string) {
  if (busy.value || lastAttemptedOtp.value === code) return;
  lastAttemptedOtp.value = code;
  error.value = null;
  busy.value = true;
  try {
    const res = await api<{
      accessToken: string;
      user: { id: string; email: string; name: string };
      workspaces?: Array<{ id: string; name: string; slug: string; role: string }>;
      defaultWorkspace?: { id: string; name: string; slug: string; role: string };
    }>('/auth/verify-otp', {
      method: 'POST',
      body: { email: email.value, otp: code },
    });
    auth.setSession(res.accessToken, res.user);
    if (res.workspaces) auth.setWorkspaces(res.workspaces);
    else if (res.defaultWorkspace) auth.setWorkspaces([res.defaultWorkspace]);
    await router.push('/dashboard');
  } catch (err: unknown) {
    error.value = extractErrorMessage(err, 'Verification failed');
  } finally {
    busy.value = false;
  }
}

watch(otp, (val) => {
  if (mode.value !== 'verify-otp') return;
  const digits = val.replace(/\D/g, '').slice(0, 6);
  if (digits !== val) {
    otp.value = digits;
    return;
  }
  if (digits.length < 6) {
    lastAttemptedOtp.value = null;
    return;
  }
  if (expiryRemainingSeconds.value <= 0 && expiresAt.value) {
    error.value = 'This verification code has expired. Click Resend code to receive a new one.';
    return;
  }
  void verifyOtpAutomatically(digits);
});

async function resend() {
  error.value = null;
  busy.value = true;
  try {
    const res = await api<{ expiresAt: string; resendAvailableAt: string }>('/auth/resend-otp', {
      method: 'POST',
      body: { email: email.value },
    });
    expiresAt.value = res.expiresAt;
    resendAvailableAt.value = res.resendAvailableAt;
    lastAttemptedOtp.value = null;
    otp.value = '';
  } catch (err: unknown) {
    error.value = extractErrorMessage(err, 'Failed to resend code');
  } finally {
    busy.value = false;
  }
}

async function submit() {
  if (mode.value === 'verify-otp') return;
  error.value = null;
  busy.value = true;
  try {
    if (mode.value === 'register') {
      const res = await api<{
        verificationRequired: boolean;
        email: string;
        expiresAt: string;
        resendAvailableAt: string;
      }>('/auth/register', {
        method: 'POST',
        body: { name: name.value, email: email.value, password: password.value },
      });
      email.value = res.email;
      expiresAt.value = res.expiresAt;
      resendAvailableAt.value = res.resendAvailableAt;
      lastAttemptedOtp.value = null;
      otp.value = '';
      mode.value = 'verify-otp';
      return;
    }

    const res = await api<{
      accessToken: string;
      user: { id: string; email: string; name: string };
      workspaces?: Array<{ id: string; name: string; slug: string; role: string }>;
      defaultWorkspace?: { id: string; name: string; slug: string; role: string };
    }>('/auth/login', {
      method: 'POST',
      body: { email: email.value, password: password.value },
    });
    auth.setSession(res.accessToken, res.user);
    if (res.workspaces) auth.setWorkspaces(res.workspaces);
    else if (res.defaultWorkspace) auth.setWorkspaces([res.defaultWorkspace]);
    await router.push('/dashboard');
  } catch (err: unknown) {
    const fetchErr = err as { statusCode?: number; data?: { error?: string; email?: string; expiresAt?: string; resendAvailableAt?: string } };
    if (
      mode.value === 'register' &&
      fetchErr?.statusCode === 409 &&
      fetchErr.data?.error === 'PendingVerificationExists' &&
      fetchErr.data.email &&
      fetchErr.data.expiresAt &&
      fetchErr.data.resendAvailableAt
    ) {
      email.value = fetchErr.data.email;
      expiresAt.value = fetchErr.data.expiresAt;
      resendAvailableAt.value = fetchErr.data.resendAvailableAt;
      lastAttemptedOtp.value = null;
      otp.value = '';
      mode.value = 'verify-otp';
      return;
    }
    error.value = extractErrorMessage(err, 'Authentication failed');
  } finally {
    busy.value = false;
  }
}
</script>
