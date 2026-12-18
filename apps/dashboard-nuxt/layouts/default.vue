<template>
  <div class="min-h-screen bg-[#0B1120] text-slate-100 flex">
    <aside class="w-64 border-r border-slate-800 bg-[#0E1526] p-4 flex flex-col justify-between gap-4 shrink-0">
      <div class="space-y-4">
        <div class="flex items-center justify-between">
          <NuxtLink to="/" class="text-lg font-bold text-white">zenvoket</NuxtLink>
          <span class="text-[11px] font-mono text-indigo-400">v1</span>
        </div>

        <div v-if="auth.workspaces.length > 0">
          <label for="nuxt-ws-select" class="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
            Workspace
          </label>
          <select
            id="nuxt-ws-select"
            :value="auth.activeWorkspaceId || ''"
            @change="onWorkspaceChange(($event.target as HTMLSelectElement).value)"
            class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option v-for="ws in auth.workspaces" :key="ws.id" :value="ws.id">
              {{ ws.name }} ({{ ws.role }})
            </option>
          </select>
        </div>

        <nav class="flex flex-col gap-1 text-sm">
          <NuxtLink to="/dashboard" class="px-3 py-2 rounded-lg hover:bg-slate-800" active-class="bg-slate-800 text-white">Overview</NuxtLink>
          <NuxtLink to="/endpoints" class="px-3 py-2 rounded-lg hover:bg-slate-800" active-class="bg-slate-800 text-white">Endpoints</NuxtLink>
          <NuxtLink to="/events" class="px-3 py-2 rounded-lg hover:bg-slate-800" active-class="bg-slate-800 text-white">Events</NuxtLink>
          <NuxtLink to="/deliveries" class="px-3 py-2 rounded-lg hover:bg-slate-800" active-class="bg-slate-800 text-white">Deliveries</NuxtLink>
          <NuxtLink to="/dlq" class="px-3 py-2 rounded-lg hover:bg-slate-800" active-class="bg-slate-800 text-white">Dead Letter Queue</NuxtLink>
          <NuxtLink to="/analytics" class="px-3 py-2 rounded-lg hover:bg-slate-800" active-class="bg-slate-800 text-white">Analytics</NuxtLink>
          <NuxtLink to="/audit-logs" class="px-3 py-2 rounded-lg hover:bg-slate-800" active-class="bg-slate-800 text-white">Audit Logs</NuxtLink>
          <NuxtLink to="/api-keys" class="px-3 py-2 rounded-lg hover:bg-slate-800" active-class="bg-slate-800 text-white">API Keys</NuxtLink>
          <NuxtLink to="/settings" class="px-3 py-2 rounded-lg hover:bg-slate-800" active-class="bg-slate-800 text-white">Settings</NuxtLink>
        </nav>
      </div>

      <div class="pt-4 border-t border-slate-800 text-xs space-y-2">
        <template v-if="auth.user">
          <p class="font-medium text-white truncate">{{ auth.user.name }}</p>
          <p class="font-mono text-slate-400 truncate">{{ auth.user.email }}</p>
          <button
            type="button"
            @click="logout"
            class="w-full px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-left text-slate-300"
          >
            Sign Out
          </button>
        </template>
        <NuxtLink
          v-else
          to="/login"
          class="block px-3 py-2 rounded-lg bg-indigo-600 text-white text-center font-medium"
        >
          Sign In
        </NuxtLink>
      </div>
    </aside>

    <main class="flex-1 p-6 max-w-7xl mx-auto">
      <slot />
    </main>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { usezenvoketApi } from '../composables/useApi';
import { useAuthStore } from '../stores/auth';

const auth = useAuthStore();
const api = usezenvoketApi();
const router = useRouter();

onMounted(async () => {
  if (!auth.hydrated) {
    try {
      const me = await api<{
        user: { id: string; email: string; name: string };
        workspaces?: Array<{ id: string; name: string; slug: string; role: string }>;
      }>('/auth/me');
      if (me?.user) {
        auth.user = me.user;
        auth.hydrated = true;
      }
      if (me?.workspaces) {
        auth.setWorkspaces(me.workspaces);
      } else if (auth.workspaces.length === 0) {
        const wsRes = await api<{ items: Array<{ id: string; name: string; slug: string; role: string }> }>('/workspaces');
        if (wsRes?.items) auth.setWorkspaces(wsRes.items);
      }
    } catch {
      auth.clearSession();
    }
  }
});

function onWorkspaceChange(workspaceId: string) {
  auth.setActiveWorkspace(workspaceId);
}

async function logout() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } finally {
    auth.clearSession();
    await router.push('/login');
  }
}
</script>
