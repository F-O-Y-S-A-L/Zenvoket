<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between gap-4">
      <h1 class="text-2xl font-bold text-white">Workspace Overview</h1>
      <button type="button" @click="load" class="px-3 py-1.5 rounded-lg border border-slate-700 text-xs hover:bg-slate-800">
        Refresh
      </button>
    </div>

    <div v-if="error" class="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
      {{ error }}
    </div>

    <div class="grid grid-cols-2 md:grid-cols-4 gap-4" v-if="overview">
      <div class="rounded-xl border border-slate-800 bg-[#131C2E] p-4">
        <p class="text-xs text-slate-400">Events</p>
        <p class="text-2xl font-mono font-bold mt-1">{{ overview.totalEvents }}</p>
      </div>
      <div class="rounded-xl border border-slate-800 bg-[#131C2E] p-4">
        <p class="text-xs text-slate-400">Deliveries</p>
        <p class="text-2xl font-mono font-bold mt-1">{{ overview.totalDeliveries }}</p>
      </div>
      <div class="rounded-xl border border-slate-800 bg-[#131C2E] p-4">
        <p class="text-xs text-slate-400">Succeeded</p>
        <p class="text-2xl font-mono font-bold mt-1 text-emerald-400">{{ overview.succeededDeliveries }}</p>
      </div>
      <div class="rounded-xl border border-slate-800 bg-[#131C2E] p-4">
        <p class="text-xs text-slate-400">P95 Latency</p>
        <p class="text-2xl font-mono font-bold mt-1">{{ overview.p95LatencyMs }} ms</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { usezenvoketApi } from '../../composables/useApi';
import { useAuthStore } from '../../stores/auth';

const api = usezenvoketApi();
const auth = useAuthStore();
const overview = ref<{ totalEvents: number; totalDeliveries: number; succeededDeliveries: number; p95LatencyMs: number } | null>(null);
const error = ref<string | null>(null);

async function load() {
  error.value = null;
  try {
    const res = await api<{ overview: typeof overview.value }>('/analytics/overview');
    overview.value = res.overview;
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Unable to load workspace overview';
  }
}

watch(() => auth.activeWorkspaceId, () => {
  if (auth.activeWorkspaceId) void load();
});

onMounted(() => {
  void load();
});
</script>
