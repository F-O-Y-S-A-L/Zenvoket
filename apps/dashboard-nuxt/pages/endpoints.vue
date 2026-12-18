<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-2xl font-bold text-white">Webhook Endpoints</h1>
        <p class="text-xs text-slate-400 mt-1">
          Configure Production HTTPS, Local Development (Tunnel or Local Agent),
          or a Built-in Test Receiver.
        </p>
      </div>
      <button
        type="button"
        @click="load"
        class="px-3 py-1.5 rounded-lg border border-slate-700 text-xs hover:bg-slate-800"
      >
        Refresh
      </button>
    </div>

    <div class="rounded-xl border border-slate-800 bg-[#131C2E] p-5 space-y-4">
      <div class="grid sm:grid-cols-3 gap-3">
        <button
          type="button"
          @click="mode = 'production'"
          :class="
            mode === 'production'
              ? 'border-indigo-500 bg-indigo-500/10'
              : 'border-slate-800 bg-[#0B1120]'
          "
          class="text-left rounded-lg border p-3 transition-colors"
        >
          <div class="text-xs font-semibold text-white">
            Production Endpoint
          </div>
          <div class="text-[11px] text-slate-400 mt-0.5">
            External HTTPS URL with strict SSRF protection
          </div>
        </button>
        <button
          type="button"
          @click="mode = 'local_agent'"
          :class="
            mode === 'local_agent' || mode === 'local_tunnel'
              ? 'border-indigo-500 bg-indigo-500/10'
              : 'border-slate-800 bg-[#0B1120]'
          "
          class="text-left rounded-lg border p-3 transition-colors"
        >
          <div class="text-xs font-semibold text-white">Local Development</div>
          <div class="text-[11px] text-slate-400 mt-0.5">
            Authenticated Local Agent CLI or HTTPS Tunnel
          </div>
        </button>
        <button
          type="button"
          @click="mode = 'test_receiver'"
          :class="
            mode === 'test_receiver'
              ? 'border-indigo-500 bg-indigo-500/10'
              : 'border-slate-800 bg-[#0B1120]'
          "
          class="text-left rounded-lg border p-3 transition-colors"
        >
          <div class="text-xs font-semibold text-white">
            Built-in Test Receiver
          </div>
          <div class="text-[11px] text-slate-400 mt-0.5">
            Zero-setup receiver inside this workspace
          </div>
        </button>
      </div>

      <div
        v-if="mode === 'local_agent' || mode === 'local_tunnel'"
        class="flex gap-2"
      >
        <button
          type="button"
          @click="mode = 'local_agent'"
          :class="
            mode === 'local_agent'
              ? 'bg-indigo-600 text-white'
              : 'bg-[#0B1120] text-slate-300 border border-slate-700'
          "
          class="px-3 py-1 rounded-md text-xs font-medium"
        >
          Local Agent CLI (localhost)
        </button>
        <button
          type="button"
          @click="mode = 'local_tunnel'"
          :class="
            mode === 'local_tunnel'
              ? 'bg-indigo-600 text-white'
              : 'bg-[#0B1120] text-slate-300 border border-slate-700'
          "
          class="px-3 py-1 rounded-md text-xs font-medium"
        >
          HTTPS Tunnel URL
        </button>
      </div>

      <form
        @submit.prevent="createEndpoint"
        class="grid md:grid-cols-4 gap-3 items-end"
      >
        <div
          v-if="mode === 'production' || mode === 'local_tunnel'"
          class="md:col-span-2"
        >
          <label class="block text-xs text-slate-400 mb-1"
            >HTTPS Destination URL</label
          >
          <div class="flex gap-2">
            <input
              v-model="url"
              type="url"
              required
              :placeholder="
                mode === 'local_tunnel'
                  ? 'https://dev.trycloudflare.com/webhooks'
                  : 'https://webhooks.example.com/hook'
              "
              class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs font-mono text-white"
            />
            <button
              type="button"
              @click="testConnection"
              :disabled="!url || testingConn"
              class="px-3 py-2 rounded-lg border border-slate-700 text-xs text-slate-200 hover:bg-slate-800 whitespace-nowrap"
            >
              {{ testingConn ? "Testing..." : "Test" }}
            </button>
          </div>
        </div>
        <div v-else-if="mode === 'local_agent'" class="md:col-span-2">
          <label class="block text-xs text-slate-400 mb-1"
            >Local Forward Target (SSRF-safe CLI)</label
          >
          <input
            v-model="localTargetUrl"
            type="url"
            required
            placeholder="http://localhost:4000/webhooks"
            class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs font-mono text-white"
          />
        </div>
        <div v-else class="md:col-span-2">
          <div
            class="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200"
          >
            Creates an isolated workspace HTTP receiver with live capture &amp;
            HMAC validation.
          </div>
        </div>

        <div>
          <label class="block text-xs text-slate-400 mb-1"
            >Subscribed Event Types</label
          >
          <input
            v-model="eventTypes"
            type="text"
            required
            class="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs font-mono text-white"
          />
        </div>
        <button
          type="submit"
          class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
        >
          Create Endpoint
        </button>
      </form>

      <div
        v-if="connMessage"
        class="rounded-lg border border-slate-700 bg-[#0B1120] p-3 text-xs text-slate-200"
      >
        {{ connMessage }}
      </div>

      <div
        v-if="createdTokenInfo"
        class="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200 space-y-1 font-mono"
      >
        <div>Signing Secret: {{ createdTokenInfo.signingSecret }}</div>
        <div v-if="createdTokenInfo.localAgentToken">
          Local Agent Token: {{ createdTokenInfo.localAgentToken }}
        </div>
      </div>
    </div>

    <div
      v-if="error"
      class="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300"
    >
      {{ error }}
    </div>

    <div
      class="rounded-xl border border-slate-800 bg-[#131C2E] overflow-x-auto"
    >
      <table class="w-full text-left text-xs">
        <thead class="border-b border-slate-800 text-slate-400">
          <tr>
            <th class="py-3 px-4">URL / Target</th>
            <th class="py-3 px-4">Mode</th>
            <th class="py-3 px-4">Event Types</th>
            <th class="py-3 px-4">Status</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800">
          <tr v-for="ep in endpoints" :key="ep.id">
            <td class="py-3 px-4 font-mono text-indigo-300">{{ ep.url }}</td>
            <td class="py-3 px-4 font-mono text-slate-400">
              {{
                ep.deliveryMode ||
                (ep.isBuiltInTestReceiver ? "test_receiver" : "production")
              }}
            </td>
            <td class="py-3 px-4 font-mono text-slate-300">
              {{ ep.subscribedEventTypes.join(", ") }}
            </td>
            <td class="py-3 px-4 font-mono">{{ ep.status }}</td>
            <td class="py-3 px-4 text-right space-x-3">
              <button
                type="button"
                @click="toggle(ep)"
                class="text-slate-300 hover:underline"
              >
                {{ ep.status === "enabled" ? "Disable" : "Enable" }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted } from 'vue';
import { usezenvoketApi } from '../composables/useApi';
import { useAuthStore } from '../stores/auth';

interface EndpointRow {
  id: string;
  url: string;
  status: string;
  deliveryMode?: string;
  isBuiltInTestReceiver?: boolean;
  subscribedEventTypes: string[];
}

const api = usezenvoketApi();
const auth = useAuthStore();
const endpoints = ref<EndpointRow[]>([]);
const mode = ref<
  "production" | "local_tunnel" | "local_agent" | "test_receiver"
>("production");
const url = ref("");
const localTargetUrl = ref("http://localhost:4000/webhooks");
const eventTypes = ref("order.created, payment.succeeded");
const error = ref<string | null>(null);
const testingConn = ref(false);
const connMessage = ref<string | null>(null);
const createdTokenInfo = ref<{
  signingSecret: string;
  localAgentToken?: string;
} | null>(null);

async function load() {
  error.value = null;
  try {
    const res = await api<{ items: EndpointRow[] }>("/endpoints");
    endpoints.value = res.items;
  } catch (err: unknown) {
    error.value =
      err instanceof Error ? err.message : "Failed to load endpoints";
  }
}

async function testConnection() {
  error.value = null;
  connMessage.value = null;
  testingConn.value = true;
  try {
    const res = await api<{
      ok: boolean;
      message: string;
      latencyMs: number;
      suggestion?: string | null;
    }>("/endpoints/test-connection", {
      method: "POST",
      body: { url: url.value },
    });
    connMessage.value = `${res.message} (${res.latencyMs}ms)${res.suggestion ? ` — ${res.suggestion}` : ""}`;
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : "Connection test failed";
  } finally {
    testingConn.value = false;
  }
}

async function createEndpoint() {
  error.value = null;
  createdTokenInfo.value = null;
  try {
    const res = await api<{ signingSecret: string; localAgentToken?: string }>(
      "/endpoints",
      {
        method: "POST",
        body: {
          deliveryMode: mode.value,
          url:
            mode.value === "production" || mode.value === "local_tunnel"
              ? url.value
              : undefined,
          localTargetUrl:
            mode.value === "local_agent" ? localTargetUrl.value : undefined,
          isBuiltInTestReceiver: mode.value === "test_receiver",
          subscribedEventTypes: eventTypes.value
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        },
      },
    );
    createdTokenInfo.value = {
      signingSecret: res.signingSecret,
      localAgentToken: res.localAgentToken,
    };
    url.value = "";
    await load();
  } catch (err: unknown) {
    error.value =
      err instanceof Error ? err.message : "Failed to create endpoint";
  }
}

async function toggle(ep: EndpointRow) {
  await api(`/endpoints/${ep.id}`, {
    method: "PATCH",
    body: { status: ep.status === "enabled" ? "disabled" : "enabled" },
  });
  await load();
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
