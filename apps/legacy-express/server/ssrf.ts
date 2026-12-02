import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { config } from './config.ts';

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  '169.254.169.254',
]);

const RESTRICTED_PORTS = new Set([
  21, 22, 23, 25, 53,
  110, 111, 135, 137, 138, 139, 143, 389, 445, 465, 587, 636, 993, 995,
  1433, 1521, 2049, 2375, 2376, 3306, 3389, 5432, 5900, 6379, 6380,
  9200, 11211, 27017, 27018, 27019,
]);

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function inCidr4(ip: string, base: string, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

export function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.split('%')[0].trim().toLowerCase();
  const version = net.isIP(ip);
  if (version === 4) {
    return (
      inCidr4(ip, '0.0.0.0', 8) || // Unspecified / current network
      inCidr4(ip, '10.0.0.0', 8) || // RFC 1918 private
      inCidr4(ip, '100.64.0.0', 10) || // CGNAT
      inCidr4(ip, '127.0.0.0', 8) || // Loopback
      inCidr4(ip, '169.254.0.0', 16) || // Link-local & Cloud metadata
      inCidr4(ip, '172.16.0.0', 12) || // RFC 1918 private
      inCidr4(ip, '192.0.0.0', 24) || // IETF protocol assignments
      inCidr4(ip, '192.0.2.0', 24) || // TEST-NET-1
      inCidr4(ip, '192.168.0.0', 16) || // RFC 1918 private
      inCidr4(ip, '198.18.0.0', 15) || // Benchmarking
      inCidr4(ip, '198.51.100.0', 24) || // TEST-NET-2
      inCidr4(ip, '203.0.113.0', 24) || // TEST-NET-3
      inCidr4(ip, '224.0.0.0', 4) || // Multicast
      inCidr4(ip, '240.0.0.0', 4) // Reserved / broadcast
    );
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 addresses (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice(7);
      if (net.isIP(mapped) === 4) return isBlockedIp(mapped);
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isBlockedIp(v4);
        }
      }
      return true;
    }
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // Unique local ULA fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true; // Link-local fe80::/10
    }
    if (ip.startsWith('ff')) return true; // Multicast ff00::/8
    if (ip.startsWith('2001:db8:')) return true; // Documentation 2001:db8::/32
    if (ip.startsWith('64:ff9b:')) return true; // NAT64 64:ff9b::/96
    if (ip.startsWith('100::')) return true; // Discard 100::/64
    return false;
  }
  return true;
}

export function validateWebhookUrlStatic(
  rawUrl: string,
  options: { allowHttp?: boolean } = {}
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SsrfBlockedError('Invalid webhook URL format');
  }

  const allowHttp = options.allowHttp ?? config.allowHttpWebhooks;
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    throw new SsrfBlockedError(
      `Unsupported URL scheme "${parsed.protocol}". Only HTTPS is permitted.`
    );
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('Embedded credentials in webhook URLs are forbidden');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) {
    throw new SsrfBlockedError('Webhook URL must contain a valid hostname');
  }

  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new SsrfBlockedError(`Destination hostname "${hostname}" is blocked by SSRF policy`);
  }

  if (net.isIP(hostname) !== 0 && isBlockedIp(hostname)) {
    throw new SsrfBlockedError(`Destination IP "${hostname}" falls in a restricted range`);
  }

  const port = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === 'https:'
      ? 443
      : 80;
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || RESTRICTED_PORTS.has(port)) {
    throw new SsrfBlockedError(`Destination port ${port} is restricted`);
  }

  return parsed;
}

export async function resolveAndValidateDestination(
  rawUrl: string,
  options: { allowHttp?: boolean } = {}
): Promise<{ url: URL; pinnedIp: string; family: 4 | 6 }> {
  const parsed = validateWebhookUrlStatic(rawUrl, options);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      throw new SsrfBlockedError(`IP address ${hostname} is blocked`);
    }
    return {
      url: parsed,
      pinnedIp: hostname,
      family: net.isIP(hostname) as 4 | 6,
    };
  }

  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new SsrfBlockedError(`DNS resolution returned no addresses for ${hostname}`);
  }

  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new SsrfBlockedError(
        `DNS resolved ${hostname} to blocked address ${rec.address} (DNS rebinding protection)`
      );
    }
  }

  const chosen = records[0];
  return {
    url: parsed,
    pinnedIp: chosen.address,
    family: (chosen.family === 6 ? 6 : 4) as 4 | 6,
  };
}

export async function sendPinnedWebhookRequest(params: {
  url: string;
  body: string;
  headers: Record<string, string>;
  timeoutMs: number;
  allowHttp?: boolean;
  maxResponseBytes?: number;
}): Promise<{
  statusCode: number;
  headers: Record<string, string>;
  bodyPreview: string;
  durationMs: number;
}> {
  const maxResponseBytes = params.maxResponseBytes ?? 65536;
  const resolved = await resolveAndValidateDestination(params.url, { allowHttp: params.allowHttp });
  const start = Date.now();
  const targetUrl = resolved.url;
  const isHttps = targetUrl.protocol === 'https:';
  const transport = isHttps ? https : http;
  const port = targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishErr = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const req = transport.request(
      {
        hostname: targetUrl.hostname,
        port,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: 'POST',
        headers: {
          ...params.headers,
          Host: targetUrl.host,
          'Content-Length': Buffer.byteLength(params.body, 'utf8').toString(),
        },
        lookup: (_hostname, _opts, cb) => {
          cb(null, resolved.pinnedIp, resolved.family);
        },
        servername: isHttps ? targetUrl.hostname : undefined,
        timeout: params.timeoutMs,
      },
      (res) => {
        // Redirects are blocked by default to prevent redirect-based SSRF bypasses
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400) {
          res.resume();
          return finishErr(
            new SsrfBlockedError(`HTTP ${res.statusCode} redirect blocked by SSRF policy`)
          );
        }

        const chunks: Buffer[] = [];
        let total = 0;

        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total <= maxResponseBytes) {
            chunks.push(chunk);
          } else if (chunks.length > 0 && total - chunk.length < maxResponseBytes) {
            chunks.push(chunk.subarray(0, maxResponseBytes - (total - chunk.length)));
          }
        });

        res.on('end', () => {
          if (settled) return;
          settled = true;
          const flatHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') flatHeaders[k] = v;
            else if (Array.isArray(v)) flatHeaders[k] = v.join(', ');
          }
          const rawPreview = Buffer.concat(chunks).toString('utf8').slice(0, 4096);
          resolve({
            statusCode: res.statusCode || 0,
            headers: flatHeaders,
            bodyPreview: rawPreview,
            durationMs: Date.now() - start,
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Delivery request timed out after ${params.timeoutMs}ms`));
    });
    req.on('error', (err) => finishErr(err));
    req.write(params.body);
    req.end();
  });
}
