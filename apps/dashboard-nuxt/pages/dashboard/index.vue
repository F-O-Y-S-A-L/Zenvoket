<template>
  <div class="space-y-6">
    <h1 class="text-2xl font-bold text-white">Workspace Overview</h1>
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
const api = useHookRelayApi();
const overview = ref<{ totalEvents: number; totalDeliveries: number; succeededDeliveries: number; p95LatencyMs: number } | null>(null);
onMounted(async () => {
  const res = await api<{ overview: typeof overview.value }>('/analytics/overview').catch(() => null);
  if (res) overview.value = res.overview;
});
</script>
