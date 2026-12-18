<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between gap-4">
      <h1 class="text-2xl font-bold text-white">Deliveries</h1>
      <button type="button" @click="load" class="px-3 py-1.5 rounded-lg border border-slate-700 text-xs hover:bg-slate-800">
        Refresh
      </button>
    </div>

    <div v-if="error" class="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">{{ error }}</div>

    <div class="rounded-xl border border-slate-800 bg-[#131C2E] overflow-x-auto">
      <table class="w-full text-left text-xs">
        <thead class="border-b border-slate-800 text-slate-400">
          <tr>
            <th class="py-3 px-4">Delivery ID</th>
            <th class="py-3 px-4">Event Type</th>
            <th class="py-3 px-4">Status</th>
            <th class="py-3 px-4">Attempts</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800">
          <tr v-for="del in deliveries" :key="del.id">
            <td class="py-3 px-4 font-mono text-indigo-300">{{ del.id }}</td>
            <td class="py-3 px-4 font-mono">{{ del.eventType }}</td>
            <td class="py-3 px-4 font-mono">{{ del.status }}</td>
            <td class="py-3 px-4 font-mono">{{ del.attemptCount }} / {{ del.maxAttempts }}</td>
            <td class="py-3 px-4 text-right space-x-3">
              <button type="button" @click="replay(del.id)" class="text-indigo-400 hover:underline">Replay</button>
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
interface DeliveryRow {
  id: string;
  eventType: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
}

const api = usezenvoketApi();
const auth = useAuthStore();
const deliveries = ref<DeliveryRow[]>([]);
const error = ref<string | null>(null);

async function load() {
  error.value = null;
  try {
    const res = await api<{ items: DeliveryRow[] }>('/deliveries?limit=25');
    deliveries.value = res.items;
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Failed to load deliveries';
  }
}

async function replay(id: string) {
  await api(`/deliveries/${id}/replay`, { method: 'POST' });
  await load();
}

watch(() => auth.activeWorkspaceId, () => {
  if (auth.activeWorkspaceId) void load();
});

onMounted(() => {
  void load();
});
</script>
