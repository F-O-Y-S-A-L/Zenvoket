<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between gap-4">
      <h1 class="text-2xl font-bold text-white">Analytics</h1>
      <button
        type="button"
        @click="load"
        class="px-3 py-1.5 rounded-lg border border-slate-700 text-xs hover:bg-slate-800"
      >
        Refresh
      </button>
    </div>

    <div
      v-if="error"
      class="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300"
    >
      {{ error }}
    </div>

    <div v-if="overview" class="grid grid-cols-2 md:grid-cols-4 gap-4">
      <div class="rounded-xl border border-slate-800 bg-[#131C2E] p-4">
        <p class="text-xs text-slate-400">Success Rate</p>
        <p class="text-2xl font-mono font-bold mt-1 text-emerald-400">
          {{ overview.successRatePercent }}%
        </p>
      </div>
      <div class="rounded-xl border border-slate-800 bg-[#131C2E] p-4">
        <p class="text-xs text-slate-400">Avg Latency</p>
        <p class="text-2xl font-mono font-bold mt-1">
          {{ overview.avgLatencyMs }} ms
        </p>
      </div>
      <div class="rounded-xl border border-slate-800 bg-[#131C2E] p-4">
        <p class="text-xs text-slate-400">Total Attempts</p>
        <p class="text-2xl font-mono font-bold mt-1">
          {{ overview.totalAttempts }}
        </p>
      </div>
      <div class="rounded-xl border border-slate-800 bg-[#131C2E] p-4">
        <p class="text-xs text-slate-400">DLQ Count</p>
        <p class="text-2xl font-mono font-bold mt-1 text-rose-400">
          {{ overview.dlqDeliveries }}
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {usezenvoketApi } from "../composables/useApi";
import { ref, watch, onMounted } from "vue";
import { useAuthStore } from "../stores/auth";

const api = usezenvoketApi();
const auth = useAuthStore();
const overview = ref<{
  successRatePercent: number;
  avgLatencyMs: number;
  totalAttempts: number;
  dlqDeliveries: number;
} | null>(null);
const error = ref<string | null>(null);

async function load() {
  error.value = null;
  try {
    const res = await api<{ overview: typeof overview.value }>(
      "/analytics/overview",
    );
    overview.value = res.overview;
  } catch (err: unknown) {
    error.value =
      err instanceof Error ? err.message : "Failed to load analytics";
  }
}

watch(
  () => auth.activeWorkspaceId,
  () => {
    if (auth.activeWorkspaceId) void load();
  },
);

onMounted(() => {
  void load();
});
</script>
