<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between gap-4">
      <h1 class="text-2xl font-bold text-white">Webhook Endpoints</h1>
      <button type="button" @click="load" class="px-3 py-1.5 rounded-lg border border-slate-700 text-xs hover:bg-slate-800">
        Refresh
      </button>
    </div>

    <form @submit.prevent="createEndpoint" class="rounded-xl border border-slate-800 bg-[#131C2E] p-4 grid md:grid-cols-3 gap-3 items-end">
      <div>
        <label class="block text-xs text-slate-400 mb-1">HTTPS Destination URL</label>
        <input v-model="url" type="url" required placeholder="https://webhooks.example.com/hook" class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs font-mono text-white" />
      </div>
      <div>
        <label class="block text-xs text-slate-400 mb-1">Subscribed Event Types</label>
        <input v-model="eventTypes" type="text" required class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs font-mono text-white" />
      </div>
      <button type="submit" class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold">
        Create Endpoint
      </button>
    </form>

    <div v-if="error" class="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">{{ error }}</div>

    <div class="rounded-xl border border-slate-800 bg-[#131C2E] overflow-x-auto">
      <table class="w-full text-left text-xs">
        <thead class="border-b border-slate-800 text-slate-400">
          <tr>
            <th class="py-3 px-4">URL</th>
            <th class="py-3 px-4">Event Types</th>
            <th class="py-3 px-4">Status</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800">
          <tr v-for="ep in endpoints" :key="ep.id">
            <td class="py-3 px-4 font-mono text-indigo-300">{{ ep.url }}</td>
            <td class="py-3 px-4 font-mono text-slate-300">{{ ep.subscribedEventTypes.join(', ') }}</td>
            <td class="py-3 px-4 font-mono">{{ ep.status }}</td>
            <td class="py-3 px-4 text-right space-x-3">
              <button type="button" @click="toggle(ep)" class="text-slate-300 hover:underline">
                {{ ep.status === 'enabled' ? 'Disable' : 'Enable' }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
interface EndpointRow {
  id: string;
  url: string;
  status: string;
  subscribedEventTypes: string[];
}

const api = useHookRelayApi();
const auth = useAuthStore();
const endpoints = ref<EndpointRow[]>([]);
const url = ref('');
const eventTypes = ref('order.created, payment.succeeded');
const error = ref<string | null>(null);

async function load() {
  error.value = null;
  try {
    const res = await api<{ items: EndpointRow[] }>('/endpoints');
    endpoints.value = res.items;
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Failed to load endpoints';
  }
}

async function createEndpoint() {
  error.value = null;
  try {
    await api('/endpoints', {
      method: 'POST',
      body: {
        url: url.value,
        subscribedEventTypes: eventTypes.value.split(',').map((s) => s.trim()).filter(Boolean),
      },
    });
    url.value = '';
    await load();
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Failed to create endpoint';
  }
}

async function toggle(ep: EndpointRow) {
  await api(`/endpoints/${ep.id}`, {
    method: 'PATCH',
    body: { status: ep.status === 'enabled' ? 'disabled' : 'enabled' },
  });
  await load();
}

watch(() => auth.activeWorkspaceId, () => {
  if (auth.activeWorkspaceId) void load();
});

onMounted(() => {
  void load();
});
</script>
