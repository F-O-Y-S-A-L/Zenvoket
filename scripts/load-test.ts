// Reproducible load-test script for HookRelay event ingestion throughput
const BASE_URL = process.env.HOOKRELAY_URL || 'http://localhost:3000';
const API_KEY = process.env.HOOKRELAY_API_KEY || '';
const TOTAL_REQUESTS = Number(process.env.LOAD_TOTAL || 200);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY || 20);

async function main() {
  if (!API_KEY) {
    console.error('Set HOOKRELAY_API_KEY before running load test.');
    process.exit(1);
  }
  const latencies: number[] = [];
  let succeeded = 0;
  let failed = 0;
  let nextIdx = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= TOTAL_REQUESTS) break;
      const start = performance.now();
      try {
        const res = await fetch(`${BASE_URL}/api/v1/events`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${API_KEY}`,
            'Idempotency-Key': `loadtest_${idx}_${Date.now()}`,
          },
          body: JSON.stringify({
            type: 'order.created',
            data: { orderId: `ord_${idx}`, amount: 1500, currency: 'BDT' },
          }),
        });
        latencies.push(performance.now() - start);
        if (res.ok) succeeded++;
        else failed++;
      } catch {
        failed++;
      }
    }
  };

  const t0 = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  const totalMs = performance.now() - t0;
  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
  console.log(
    JSON.stringify({ totalRequests: TOTAL_REQUESTS, succeeded, failed, durationMs: Math.round(totalMs), p95LatencyMs: Math.round(p95) }, null, 2)
  );
}

void main();
