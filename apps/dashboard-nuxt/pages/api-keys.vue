<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between gap-4">
      <h1 class="text-2xl font-bold text-white">API Keys</h1>
      <button type="button" @click="load" class="px-3 py-1.5 rounded-lg border border-slate-700 text-xs hover:bg-slate-800">
        Refresh
      </button>
    </div>

    <form @submit.prevent="createKey" class="rounded-xl border border-slate-800 bg-[#131C2E] p-4 flex flex-wrap gap-3 items-end">
      <div class="flex-1 min-w-[220px]">
        <label class="block text-xs text-slate-400 mb-1">Key Name</label>
        <input v-model="name" type="text" required placeholder="Backend Service Key" class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs text-white" />
      </div>
      <button type="submit" class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold">
        Create Key
      </button>
    </form>

    <div v-if="revealedKey" class="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs font-mono text-amber-300 break-all">
      Save your API key now (shown once): {{ revealedKey }}
    </div>
    <div v-if="error" class="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">{{ error }}</div>

    <div class="rounded-xl border border-slate-800 bg-[#131C2E] overflow-x-auto">
      <table class="w-full text-left text-xs">
        <thead class="border-b border-slate-800 text-slate-400">
          <tr>
            <th class="py-3 px-4">Name</th>
            <th class="py-3 px-4">Prefix</th>
            <th class="py-3 px-4">Scopes</th>
            <th class="py-3 px-4 text-right">Action</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800">
          <tr v-for="k in keys" :key="k.id">
            <td class="py-3 px-4 font-medium">{{ k.name }}</td>
            <td class="py-3 px-4 font-mono text-slate-300">{{ k.keyPrefix }}...</td>
            <td class="py-3 px-4 font-mono text-slate-400">{{ k.scopes.join(', ') }}</td>
            <td class="py-3 px-4 text-right">
              <button v-if="!k.revokedAt" type="button" @click="revoke(k.id)" class="text-rose-400 hover:underline">Revoke</button>
              <span v-else class="text-slate-500">Revoked</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { usezenvoketApi } from "../composables/useApi";
import { useAuthStore } from "../stores/auth";
import { ref, watch, onMounted } from "vue";
interface KeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  revokedAt: string | null;
}

const api = usezenvoketApi();
const auth = useAuthStore();
const keys = ref<KeyRow[]>([]);
const name = ref('');
const revealedKey = ref<string | null>(null);
const error = ref<string | null>(null);

async function load() {
  error.value = null;
  try {
    const res = await api<{ items: KeyRow[] }>('/api-keys');
    keys.value = res.items;
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Failed to load API keys';
  }
}

async function createKey() {
  error.value = null;
  try {
    const res = await api<{ rawKey: string }>('/api-keys', {
      method: 'POST',
      body: { name: name.value, scopes: ['events:write', 'events:read'] },
    });
    revealedKey.value = res.rawKey;
    name.value = '';
    await load();
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Failed to create API key';
  }
}

async function revoke(id: string) {
  await api(`/api-keys/${id}`, { method: 'DELETE' });
  await load();
}

watch(() => auth.activeWorkspaceId, () => {
  if (auth.activeWorkspaceId) void load();
});

onMounted(() => {
  void load();
});
</script>
