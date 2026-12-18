import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT_DIR = process.cwd();

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitUntil<T>(
  fn: () => Promise<T>,
  predicate: (val: T) => boolean,
  timeoutMs = 20_000,
  intervalMs = 100,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last!: T;
  let lastErr: unknown = null;
  while (Date.now() < deadline) {
    try {
      last = await fn();
      if (predicate(last)) return last;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  if (last === undefined && lastErr) {
    throw lastErr;
  }
  return last;
}

interface CapturedSmtpMessage {
  raw: string;
}

function startLocalSmtpCaptureServer(): Promise<{
  port: number;
  messages: CapturedSmtpMessage[];
  close: () => Promise<void>;
}> {
  const messages: CapturedSmtpMessage[] = [];
  const sockets = new Set<net.Socket>();

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.write("220 127.0.0.1 ESMTP ZenvoketTest\r\n");

    let buffer = "";
    let inDataMode = false;
    let dataLines: string[] = [];

    const handleLine = (line: string) => {
      if (inDataMode) {
        if (line === ".") {
          inDataMode = false;
          messages.push({ raw: dataLines.join("\n") });
          dataLines = [];
          socket.write("250 2.0.0 Ok: queued\r\n");
          return;
        }
        dataLines.push(line.startsWith("..") ? line.slice(1) : line);
        return;
      }

      const upper = line.toUpperCase();
      if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
        socket.write("250-127.0.0.1 Hello\r\n250 SIZE 10485760\r\n");
      } else if (
        upper.startsWith("MAIL FROM:") ||
        upper.startsWith("RCPT TO:") ||
        upper.startsWith("RSET") ||
        upper.startsWith("NOOP")
      ) {
        socket.write("250 2.1.0 Ok\r\n");
      } else if (upper === "DATA") {
        inDataMode = true;
        dataLines = [];
        socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
      } else if (upper === "QUIT") {
        socket.write("221 2.0.0 Bye\r\n");
        socket.end();
      } else {
        socket.write("250 Ok\r\n");
      }
    };

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      while (true) {
        const idx = buffer.indexOf("\r\n");
        if (idx === -1) break;
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        handleLine(line);
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        port,
        messages,
        close: async () => {
          for (const s of sockets) s.destroy();
          await new Promise<void>((res) => server.close(() => res()));
        },
      });
    });
  });
}

async function fetchJson(
  url: string,
  init?: RequestInit,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = { raw: text };
  }
  return { status: res.status, body };
}

function ensureCompiledAppsExist(): void {
  const targets = [
    path.join(ROOT_DIR, "apps/api/dist/main.js"),
    path.join(ROOT_DIR, "apps/outbox-dispatcher/dist/main.js"),
    path.join(ROOT_DIR, "apps/worker/dist/main.js"),
  ];
  if (targets.some((p) => !fs.existsSync(p))) {
    execFileSync(
      process.platform === "win32" ? "npm.cmd" : "npm",
      ["run", "typecheck"],
      {
        cwd: ROOT_DIR,
        stdio: "pipe",
      },
    );
  }
}

function spawnRoleProcess(
  label: string,
  scriptPath: string,
  env: Record<string, string>,
): { child: ChildProcess; logs: string[] } {
  const logs: string[] = [];
  const child = spawn(process.execPath, [scriptPath], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) =>
    logs.push(`[${label}:out] ${d.toString("utf8")}`),
  );
  child.stderr.on("data", (d) =>
    logs.push(`[${label}:err] ${d.toString("utf8")}`),
  );
  return { child, logs };
}

async function stopProcessGracefully(
  proc: ChildProcess | undefined,
): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  if (!proc) {
    return { code: null, signal: null };
  }

  if (proc.exitCode !== null || proc.signalCode !== null) {
    return {
      code: proc.exitCode,
      signal: proc.signalCode,
    };
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
    }, 8_000);

    proc.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });

    proc.kill("SIGTERM");
  });
}

describe("Multi-Process OS Separation (API + Outbox + 2x Workers over HTTP & SSE)", () => {
  let replSet: MongoMemoryReplSet;
  let smtpServer: Awaited<ReturnType<typeof startLocalSmtpCaptureServer>>;
  let apiProc: { child: ChildProcess; logs: string[] } | undefined;
  let outboxProc: { child: ChildProcess; logs: string[] } | undefined;
  let workerProcA: { child: ChildProcess; logs: string[] } | undefined;
  let workerProcB: { child: ChildProcess; logs: string[] } | undefined;
  let apiPort = 0;
  let outboxPort = 0;
  let workerAPort = 0;
  let workerBPort = 0;

  beforeAll(async () => {
    ensureCompiledAppsExist();
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: "zenvoket_os_rs" },
    });
    smtpServer = await startLocalSmtpCaptureServer();

    [apiPort, outboxPort, workerAPort, workerBPort] = await Promise.all([
      getFreePort(),
      getFreePort(),
      getFreePort(),
      getFreePort(),
    ]);

    const baseEnv: Record<string, string> = {
      NODE_ENV: "production",
      MONGODB_URI: replSet.getUri("zenvoket_os_multiprocess"),
      MONGODB_DB_NAME: "zenvoket_os_multiprocess",
      APP_URL: `http://127.0.0.1:${apiPort}`,
      PUBLIC_URL: `http://127.0.0.1:${apiPort}`,
      FRONTEND_URL: `http://127.0.0.1:${apiPort}`,
      CORS_ORIGINS: `http://127.0.0.1:${apiPort}`,
      TRUSTED_ORIGINS: `http://127.0.0.1:${apiPort}`,
      JWT_ACCESS_SECRET: crypto.randomBytes(32).toString("hex"),
      JWT_REFRESH_SECRET: crypto.randomBytes(32).toString("hex"),
      API_KEY_PEPPER: crypto.randomBytes(32).toString("hex"),
      SIGNING_MASTER_KEY: crypto.randomBytes(32).toString("hex"),
      SIGNING_KEY_VERSION: "v1",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtpServer.port),
      SMTP_SECURE: "false",
      EMAIL_FROM: "Zenvoket Test <noreply@zenvoket.test>",
      SERVE_FRONTEND: "false",
      ZENVOKET_DISABLE_DISK_STORE: "true",
      ALLOW_HTTP_WEBHOOKS: "false",
      WEBHOOK_MAX_ATTEMPTS: "2",
      WORKER_POLL_MS: "60",
      OUTBOX_POLL_MS: "60",
      JOB_LEASE_MS: "5000",
    };

    apiProc = spawnRoleProcess(
      "api",
      path.join(ROOT_DIR, "apps/api/dist/main.js"),
      {
        ...baseEnv,
        PROCESS_ROLE: "api",
        ENABLE_HTTP: "true",
        ENABLE_WORKER: "false",
        ENABLE_OUTBOX: "false",
        PORT: String(apiPort),
      },
    );

    outboxProc = spawnRoleProcess(
      "outbox",
      path.join(ROOT_DIR, "apps/outbox-dispatcher/dist/main.js"),
      {
        ...baseEnv,
        PROCESS_ROLE: "outbox",
        ENABLE_HTTP: "false",
        ENABLE_WORKER: "false",
        ENABLE_OUTBOX: "true",
        OUTBOX_HEALTH_PORT: String(outboxPort),
      },
    );

    workerProcA = spawnRoleProcess(
      "workerA",
      path.join(ROOT_DIR, "apps/worker/dist/main.js"),
      {
        ...baseEnv,
        PROCESS_ROLE: "worker",
        ENABLE_HTTP: "false",
        ENABLE_WORKER: "true",
        ENABLE_OUTBOX: "false",
        WORKER_HEALTH_PORT: String(workerAPort),
      },
    );

    workerProcB = spawnRoleProcess(
      "workerB",
      path.join(ROOT_DIR, "apps/worker/dist/main.js"),
      {
        ...baseEnv,
        PROCESS_ROLE: "worker",
        ENABLE_HTTP: "false",
        ENABLE_WORKER: "true",
        ENABLE_OUTBOX: "false",
        WORKER_HEALTH_PORT: String(workerBPort),
      },
    );

    const waitReady = async (
      label: string,
      proc: { child: ChildProcess; logs: string[] },
      url: string,
    ) => {
      try {
        return await waitUntil(
          () => fetchJson(url),
          (r) => r.status === 200,
          25_000,
          150,
        );
      } catch (error) {
        throw new Error(
          `${label} failed readiness check.\n` +
            `URL: ${url}\n` +
            `PID: ${proc.child.pid}\n` +
            `Exit code: ${proc.child.exitCode}\n` +
            `Signal: ${proc.child.signalCode}\n` +
            `Process logs:\n${proc.logs.join("")}`,
          { cause: error },
        );
      }
    };
    const [apiReady, outboxReady, workerAReady, workerBReady] =
      await Promise.all([
        waitReady(
          "API",
          apiProc!,
          `http://127.0.0.1:${apiPort}/api/v1/health/ready`,
        ),
        waitReady("OUTBOX", outboxProc!, `http://127.0.0.1:${outboxPort}/`),
        waitReady("WORKER A", workerProcA!, `http://127.0.0.1:${workerAPort}/`),
        waitReady("WORKER B", workerProcB!, `http://127.0.0.1:${workerBPort}/`),
      ]);

    if (
      apiReady.status !== 200 ||
      outboxReady.status !== 200 ||
      workerAReady.status !== 200 ||
      workerBReady.status !== 200
    ) {
      throw new Error(
        `OS processes failed readiness check:\n` +
          `api=${JSON.stringify(apiReady)} logs=${apiProc.logs.join("")}\n` +
          `outbox=${JSON.stringify(outboxReady)} logs=${outboxProc.logs.join("")}\n` +
          `workerA=${JSON.stringify(workerAReady)} logs=${workerProcA.logs.join("")}\n` +
          `workerB=${JSON.stringify(workerBReady)} logs=${workerProcB.logs.join("")}`,
      );
    }
  }, 120_000);

  afterAll(async () => {
    await Promise.all([
      stopProcessGracefully(workerProcB?.child),
      stopProcessGracefully(workerProcA?.child),
      stopProcessGracefully(outboxProc?.child),
      stopProcessGracefully(apiProc?.child),
    ]);
    await smtpServer?.close().catch(() => undefined);
    await replSet?.stop().catch(() => undefined);
  }, 60_000);

  it("routes event ingestion, outbox dispatch, single-execution worker delivery, and live SSE updates across real OS processes", async () => {
    const baseUrl = `http://127.0.0.1:${apiPort}/api/v1`;

    const ready = await fetchJson(`${baseUrl}/health/ready`);
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe("ready");
    expect(ready.body.role).toBe("api");
    expect(ready.body.rolesActive).toEqual({
      http: true,
      worker: false,
      outbox: false,
    });
    expect(
      (ready.body.database as Record<string, unknown>).replicaSetTransactions,
    ).toBe(true);
    expect(ready.body.redis).toBeUndefined();

    const outboxHealth = await fetchJson(`http://127.0.0.1:${outboxPort}/`);
    expect(outboxHealth.status).toBe(200);
    expect(outboxHealth.body.role).toBe("outbox");

    const workerHealthA = await fetchJson(`http://127.0.0.1:${workerAPort}/`);
    expect(workerHealthA.status).toBe(200);
    expect(workerHealthA.body.role).toBe("worker");

    // 1. Register & verify account over real HTTP + local SMTP OTP
    const email = `os-multiprocess-${Date.now()}@zenvoket.test`;
    const reg = await fetchJson(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "OS MultiProc Tester",
        email,
        password: "StrongPassword#2026!",
      }),
    });
    expect(reg.status).toBe(202);

    const smtpCaptured = await waitUntil(
      async () => smtpServer.messages[smtpServer.messages.length - 1],
      (m) => Boolean(m && /\b(\d{6})\b/.test(m.raw)),
      10_000,
      50,
    );
    const otp = smtpCaptured.raw.match(/\b(\d{6})\b/)?.[1];
    expect(otp).toMatch(/^\d{6}$/);

    const verified = await fetchJson(`${baseUrl}/auth/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, otp }),
    });
    expect(verified.status).toBe(201);

    const token = verified.body.accessToken as string;
    const wsId = (verified.body.defaultWorkspace as { id: string }).id;
    expect(token).toBeTruthy();
    expect(wsId).toBeTruthy();

    // 2. Create Test Receiver endpoint + API key
    const ep = await fetchJson(`${baseUrl}/endpoints`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({
        deliveryMode: "test_receiver",
        description: "OS multi-process test receiver",
        subscribedEventTypes: ["*"],
      }),
    });
    expect(ep.status).toBe(201);
    const endpointId = (
      ep.body.endpoint as { id: string; testReceiverToken: string }
    ).id;
    const receiverToken = (ep.body.endpoint as { testReceiverToken: string })
      .testReceiverToken;

    const keyRes = await fetchJson(`${baseUrl}/api-keys`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "X-Workspace-Id": wsId,
      },
      body: JSON.stringify({
        name: "OS process ingest key",
        scopes: ["events:write", "events:read"],
      }),
    });
    expect(keyRes.status).toBe(201);
    const apiKey = keyRes.body.rawKey as string;

    // 3. Connect live HTTP SSE stream to API process before ingesting event
    const sseFrames: Array<{ event: string; data: Record<string, unknown> }> =
      [];
    let sseConnected = false;

    const sseReq = http.request(
      `${baseUrl}/events/stream`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Workspace-Id": wsId,
        },
      },
      (res) => {
        expect(res.statusCode).toBe(200);
        let chunkBuf = "";
        res.on("data", (chunk: Buffer) => {
          chunkBuf += chunk.toString("utf8");
          const parts = chunkBuf.split("\n\n");
          chunkBuf = parts.pop() || "";
          for (const frame of parts) {
            const evMatch = frame.match(/^event:\s*(.+)$/m);
            const dataMatch = frame.match(/^data:\s*(.+)$/m);
            if (!evMatch || !dataMatch) continue;
            const eventName = evMatch[1].trim();
            if (eventName === "connected") {
              sseConnected = true;
            }
            try {
              sseFrames.push({
                event: eventName,
                data: JSON.parse(dataMatch[1]) as Record<string, unknown>,
              });
            } catch {
              // ignore non-json comments/frames
            }
          }
        });
      },
    );
    sseReq.end();

    await waitUntil(
      async () => sseConnected,
      (v) => v === true,
      10_000,
      50,
    );

    // 4. Ingest event (twice with same Idempotency-Key) via API OS process
    const idempotencyKey = `os_idem_${Date.now()}`;
    const ingest1 = await fetchJson(`${baseUrl}/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        type: "invoice.paid",
        data: { invoiceId: "inv_os_1", amount: 4200 },
      }),
    });
    expect(ingest1.status).toBe(201);
    const eventId = (ingest1.body.event as { id: string }).id;
    const deliveryId = (
      ingest1.body.scheduling as { deliveries: Array<{ id: string }> }
    ).deliveries[0].id;

    const ingest2 = await fetchJson(`${baseUrl}/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        type: "invoice.paid",
        data: { invoiceId: "inv_os_1", amount: 4200 },
      }),
    });
    expect(ingest2.status).toBe(200);
    expect(ingest2.body.deduplicated).toBe(true);

    // 5. Wait for Outbox OS process -> Worker OS process -> MongoDB -> API OS SSE fanout
    const finalDelivery = await waitUntil(
      () =>
        fetchJson(`${baseUrl}/deliveries/${deliveryId}`, {
          headers: {
            Authorization: `Bearer ${token}`,
            "X-Workspace-Id": wsId,
          },
        }),
      (r) =>
        r.status === 200 &&
        (r.body.delivery as { status?: string })?.status === "succeeded",
      15_000,
      100,
    );
    expect(finalDelivery.status).toBe(200);
    expect((finalDelivery.body.delivery as { status: string }).status).toBe(
      "succeeded",
    );
    expect((finalDelivery.body.attempts as unknown[]).length).toBe(1);

    const captures = await fetchJson(
      `${baseUrl}/test-receiver/captures?token=${encodeURIComponent(receiverToken)}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Workspace-Id": wsId,
        },
      },
    );
    expect(captures.status).toBe(200);
    const items = captures.body.captures as Array<{
      signatureValid: boolean;
      endpointId: string;
    }>;
    expect(items.length).toBe(1);
    expect(items[0].endpointId).toBe(endpointId);
    expect(items[0].signatureValid).toBe(true);

    const matchingSse = await waitUntil(
      async () =>
        sseFrames.find(
          (f) =>
            f.event === "delivery.updated" &&
            (f.data.delivery as { id?: string; status?: string })?.id ===
              deliveryId &&
            (f.data.delivery as { status?: string })?.status === "succeeded",
        ),
      (found) => Boolean(found),
      10_000,
      50,
    );
    expect(matchingSse).toBeTruthy();
    expect(eventId).toBeTruthy();

    sseReq.destroy();

    // 6. Verify clean SIGTERM shutdown of all child OS processes (exit code 0)
    const exitCodes = await Promise.all([
      stopProcessGracefully(workerProcB?.child),
      stopProcessGracefully(workerProcA?.child),
      stopProcessGracefully(outboxProc?.child),
      stopProcessGracefully(apiProc?.child),
    ]);
    workerProcB = undefined;
    workerProcA = undefined;
    outboxProc = undefined;
    apiProc = undefined;
    if (process.platform === "win32") {
      expect(exitCodes).toEqual([
        { code: null, signal: "SIGTERM" },
        { code: null, signal: "SIGTERM" },
        { code: null, signal: "SIGTERM" },
        { code: null, signal: "SIGTERM" },
      ]);
    } else {
      expect(exitCodes).toEqual([
        { code: 0, signal: null },
        { code: 0, signal: null },
        { code: 0, signal: null },
        { code: 0, signal: null },
      ]);
    }
  });
});
