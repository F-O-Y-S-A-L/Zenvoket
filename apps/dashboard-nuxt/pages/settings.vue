<template>
  <div class="space-y-6 max-w-2xl">
    <h1 class="text-2xl font-bold text-white">Workspace Settings</h1>

    <div v-if="activeWorkspace" class="rounded-xl border border-slate-800 bg-[#131C2E] p-5 space-y-4">
      <div class="text-xs font-mono text-slate-400">
        ID: {{ activeWorkspace.id }} · Slug: {{ activeWorkspace.slug }} · Role: {{ activeWorkspace.role }}
      </div>
      <form @submit.prevent="rename" class="flex gap-3 items-end">
        <div class="flex-1">
          <label class="block text-xs text-slate-400 mb-1">Workspace Name</label>
          <input v-model="wsName" type="text" required class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs text-white" />
        </div>
        <button type="submit" class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold">
          Save
        </button>
      </form>
      <p v-if="status" class="text-xs text-emerald-400">{{ status }}</p>
      <p v-if="error" class="text-xs text-rose-400">{{ error }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { usezenvoketApi } from "../composables/useApi";
import { ref, watch, computed } from "vue";
import { useAuthStore } from "../stores/auth";
const api = usezenvoketApi();
const auth = useAuthStore();

const activeWorkspace = computed(() =>
  auth.workspaces.find((ws) => ws.id === auth.activeWorkspaceId) || null
);

const wsName = ref('');
const status = ref<string | null>(null);
const error = ref<string | null>(null);

watch(
  activeWorkspace,
  (ws) => {
    if (ws) wsName.value = ws.name;
  },
  { immediate: true }
);

async function rename() {
  if (!activeWorkspace.value) return;
  status.value = null;
  error.value = null;
  try {
    await api(`/workspaces/${activeWorkspace.value.id}`, {
      method: 'PATCH',
      body: { name: wsName.value },
    });
    const refreshed = await api<{ workspaces: typeof auth.workspaces }>('/workspaces');
    auth.setWorkspaces(refreshed.workspaces);
    status.value = 'Workspace updated';
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Update failed';
  }
}
</script>
