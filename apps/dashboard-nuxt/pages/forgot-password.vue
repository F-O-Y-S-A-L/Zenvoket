<template>
  <div class="min-h-screen bg-[#0B1120] text-slate-100 flex items-center justify-center p-6">
    <div class="w-full max-w-md rounded-xl border border-slate-800 bg-[#131C2E] p-6 space-y-5">
      <div>
        <h1 class="text-xl font-bold text-white">Reset your password</h1>
        <p class="text-xs text-slate-400 mt-1">
          Enter your account email and we will send a 60-minute single-use reset link.
        </p>
      </div>

      <form @submit.prevent="submit" class="space-y-4">
        <div>
          <label for="forgot-email" class="block text-xs text-slate-300 mb-1">Email</label>
          <input
            id="forgot-email"
            v-model="email"
            type="email"
            required
            placeholder="engineer@company.com"
            class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm text-white"
          />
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
          :disabled="busy"
          class="w-full px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold disabled:opacity-50"
        >
          {{ busy ? 'Sending...' : 'Send Reset Link' }}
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
import {usezenvoketApi } from "../composables/useApi";
import { ref, watch, onMounted } from "vue";
definePageMeta({ layout: false });

const api = usezenvoketApi();
const email = ref('');
const busy = ref(false);
const error = ref<string | null>(null);
const successMessage = ref<string | null>(null);

async function submit() {
  error.value = null;
  successMessage.value = null;
  busy.value = true;
  try {
    const res = await api<{ ok: boolean; message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: { email: email.value },
      skipAuthRetry: true,
    });
    successMessage.value = res.message;
  } catch (err: unknown) {
    const fetchErr = err as { data?: { message?: string }; message?: string };
    error.value = fetchErr.data?.message || fetchErr.message || 'Unable to process request.';
  } finally {
    busy.value = false;
  }
}
</script>
