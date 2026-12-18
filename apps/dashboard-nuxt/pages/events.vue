<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between gap-4">
      <h1 class="text-2xl font-bold text-white">Events Explorer</h1>
      <button type="button" @click="load" class="px-3 py-1.5 rounded-lg border border-slate-700 text-xs hover:bg-slate-800">
        Refresh
      </button>
    </div>

    <div v-if="error" class="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">{{ error }}</div>

    <div class="rounded-xl border border-slate-800 bg-[#131C2E] overflow-x-auto">
      <table class="w-full text-left text-xs">
        <thead class="border-b border-slate-800 text-slate-400">
          <tr>
            <th class="py-3 px-4">ID</th>
            <th class="py-3 px-4">Type</th>
            <th class="py-3 px-4">Status</th>
            <th class="py-3 px-4">Created</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800">
          <tr v-for="ev in events" :key="ev.id">
            <td class="py-3 px-4 font-mono text-indigo-300">{{ ev.id }}</td>
            <td class="py-3 px-4 font-mono">{{ ev.type }}</td>
            <td class="py-3 px-4 font-mono">{{ ev.status }}</td>
            <td class="py-3 px-4 font-mono text-slate-400">{{ new Date(ev.createdAt).toLocaleString() }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import {usezenvoketApi } from "../composables/useApi";
import { ref, watch, onMounted } from "vue";
import { useAuthStore } from "../stores/auth";
interface EventRow {
  id: string;
  type: string;
  status: string;
  createdAt: string;
}

const api = usezenvoketApi();
const auth = useAuthStore();
const events = ref<EventRow[]>([]);
const error = ref<string | null>(null);

async function load() {
  error.value = null;
  try {
    const res = await api<{ items: EventRow[] }>('/events?limit=25');
    events.value = res.items;
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Failed to load events';
  }
}

watch(() => auth.activeWorkspaceId, () => {
  if (auth.activeWorkspaceId) void load();
});

onMounted(() => {
  void load();
});
</script>
