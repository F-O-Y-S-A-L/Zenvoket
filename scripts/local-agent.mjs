#!/usr/bin/env node
// Zenvoket Local Development Agent (Pull-based localhost bridge - SSRF-safe)
// Usage: node scripts/local-agent.mjs --token hra_... --target http://localhost:4000/webhooks [--api http://localhost:3000/api/v1]
import { argv, exit } from 'node:process';

function readArg(name, fallback) {
  const idx = argv.indexOf(name);
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  return fallback;
}

const token = readArg('--token', process.env.Zenvoket_AGENT_TOKEN || '');
const targetUrl = readArg('--target', process.env.Zenvoket_LOCAL_TARGET || 'http://127.0.0.1:4000/webhooks');
const apiBase = readArg('--api', process.env.Zenvoket_API_URL || 'http://localhost:3000/api/v1').replace(/\/+$/, '');

if (!token) {
  console.error('Missing --token hra_... (or Zenvoket_AGENT_TOKEN)');
  exit(1);
}

console.log(`[Zenvoket Agent] Polling ${apiBase}/local-agent/poll -> forwarding to ${targetUrl}`);

async function pollLoop() {
  while (true) {
    try {
      const pollRes = await fetch(`${apiBase}/local-agent/poll`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ limit: 5 }),
      });

      if (!pollRes.ok) {
        const text = await pollRes.text();
        console.error(`[Zenvoket Agent] Poll error ${pollRes.status}: ${text}`);
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }

      const { deliveries } = await pollRes.json();
      for (const item of deliveries || []) {
        const reqTs = new Date().toISOString();
        const start = Date.now();
        let httpStatus = null;
        let responseBodyPreview = null;
        let responseHeadersPreview = null;
        let errorMessage = null;

        try {
          const forwardRes = await fetch(targetUrl, {
            method: 'POST',
            headers: item.headers,
            body: item.rawBody,
            signal: AbortSignal.timeout(item.timeoutMs || 5000),
          });
          httpStatus = forwardRes.status;
          responseBodyPreview = (await forwardRes.text()).slice(0, 4096);
          responseHeadersPreview = Object.fromEntries(forwardRes.headers.entries());
          console.log(`[Zenvoket Agent] Delivered ${item.eventType} (${item.deliveryId}) -> HTTP ${httpStatus}`);
        } catch (err) {
          errorMessage = err instanceof Error ? err.message : String(err);
          console.error(`[Zenvoket Agent] Local forward error (${item.deliveryId}): ${errorMessage}`);
        }

        await fetch(`${apiBase}/local-agent/ack`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            deliveryId: item.deliveryId,
            attemptNumber: item.attemptNumber,
            requestTimestamp: reqTs,
            httpStatus,
            durationMs: Date.now() - start,
            responseBodyPreview,
            responseHeadersPreview,
            errorMessage,
          }),
        }).catch((ackErr) => {
          console.error('[Zenvoket Agent] Ack failed:', ackErr);
        });
      }
    } catch (err) {
      console.error('[Zenvoket Agent] Connection error:', err instanceof Error ? err.message : err);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

void pollLoop();
