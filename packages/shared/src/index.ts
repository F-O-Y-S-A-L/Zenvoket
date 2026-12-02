import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

export const HOOKRELAY_HEADERS = {
  EVENT_ID: 'X-HookRelay-Event-Id',
  EVENT_TYPE: 'X-HookRelay-Event-Type',
  TIMESTAMP: 'X-HookRelay-Timestamp',
  SIGNATURE: 'X-HookRelay-Signature',
  DELIVERY_ID: 'X-HookRelay-Delivery-Id',
} as const;

export type WorkspaceRole = 'Owner' | 'Admin' | 'Developer' | 'Viewer';

export type DeliveryStatus =
  | 'queued'
  | 'processing'
  | 'retrying'
  | 'succeeded'
  | 'failed'
  | 'dlq'
  | 'cancelled';

export interface EncryptedSecret {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
}

export function encryptSecret(plaintext: string, masterKey: string, keyVersion = 'v1'): EncryptedSecret {
  const key = crypto.createHmac('sha256', masterKey).update(`hookrelay-enc-${keyVersion}`).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    keyVersion,
  };
}

export function decryptSecret(encrypted: EncryptedSecret, masterKey: string): string {
  const key = crypto.createHmac('sha256', masterKey).update(`hookrelay-enc-${encrypted.keyVersion}`).digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(encrypted.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(encrypted.authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export function buildCanonicalPayload(timestamp: number, eventId: string, eventType: string, rawBody: string): string {
  return `${timestamp}.${eventId}.${eventType}.${rawBody}`;
}

export function signWebhook(params: {
  secret: string;
  previousSecret?: string | null;
  timestamp: number;
  eventId: string;
  eventType: string;
  rawBody: string;
}): string {
  const canonical = buildCanonicalPayload(params.timestamp, params.eventId, params.eventType, params.rawBody);
  const primary = crypto.createHmac('sha256', params.secret).update(canonical).digest('hex');
  if (params.previousSecret) {
    const prev = crypto.createHmac('sha256', params.previousSecret).update(canonical).digest('hex');
    return `t=${params.timestamp},v1=${primary},v1_prev=${prev}`;
  }
  return `t=${params.timestamp},v1=${primary}`;
}

export class SsrfValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfValidationError';
  }
}

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  '169.254.169.254',
]);

const RESTRICTED_PORTS = new Set([
  21, 22, 23, 25, 53, 110, 111, 135, 137, 138, 139, 143, 389, 445, 465, 587, 636, 993, 995,
  1433, 1521, 2049, 2375, 2376, 3306, 3389, 5432, 5900, 6379, 6380, 9200, 11211, 27017, 27018, 27019,
]);

function ipv4Int(ip: string): number {
  const p = ip.split('.').map(Number);
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}

function inCidr(ip: string, base: string, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipv4Int(ip) & mask) === (ipv4Int(base) & mask);
}

export function isRestrictedIpAddress(rawIp: string): boolean {
  const ip = rawIp.split('%')[0].trim().toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) {
    return (
      inCidr(ip, '0.0.0.0', 8) ||
      inCidr(ip, '10.0.0.0', 8) ||
      inCidr(ip, '100.64.0.0', 10) ||
      inCidr(ip, '127.0.0.0', 8) ||
      inCidr(ip, '169.254.0.0', 16) ||
      inCidr(ip, '172.16.0.0', 12) ||
      inCidr(ip, '192.0.0.0', 24) ||
      inCidr(ip, '192.0.2.0', 24) ||
      inCidr(ip, '192.168.0.0', 16) ||
      inCidr(ip, '198.18.0.0', 15) ||
      inCidr(ip, '198.51.100.0', 24) ||
      inCidr(ip, '203.0.113.0', 24) ||
      inCidr(ip, '224.0.0.0', 4) ||
      inCidr(ip, '240.0.0.0', 4)
    );
  }
  if (ver === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice(7);
      if (net.isIP(mapped) === 4) return isRestrictedIpAddress(mapped);
      const hex = mapped.split(':');
      if (hex.length === 2) {
        const hi = parseInt(hex[0], 16);
        const lo = parseInt(hex[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          return isRestrictedIpAddress(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
        }
      }
      return true;
    }
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(ip)) return true;
    if (ip.startsWith('ff')) return true;
    if (ip.startsWith('2001:db8:')) return true;
    if (ip.startsWith('64:ff9b:')) return true;
    if (ip.startsWith('100::')) return true;
    return false;
  }
  return true;
}

export async function assertSafeDestinationUrl(rawUrl: string, allowHttp = false): Promise<{
  url: URL;
  pinnedIp: string;
  family: 4 | 6;
}> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new SsrfValidationError('Invalid URL');
  }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    throw new SsrfValidationError(`Scheme ${url.protocol} is disallowed`);
  }
  if (url.username || url.password) {
    throw new SsrfValidationError('Credentials in URL are forbidden');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || BLOCKED_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new SsrfValidationError(`Host ${host} is blocked`);
  }
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || RESTRICTED_PORTS.has(port)) {
    throw new SsrfValidationError(`Port ${port} is restricted`);
  }
  if (net.isIP(host) !== 0) {
    if (isRestrictedIpAddress(host)) throw new SsrfValidationError(`IP ${host} is restricted`);
    return { url, pinnedIp: host, family: net.isIP(host) as 4 | 6 };
  }
  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (records.length === 0) throw new SsrfValidationError(`DNS lookup failed for ${host}`);
  for (const r of records) {
    if (isRestrictedIpAddress(r.address)) {
      throw new SsrfValidationError(`DNS resolved ${host} to restricted IP ${r.address}`);
    }
  }
  return { url, pinnedIp: records[0].address, family: records[0].family === 6 ? 6 : 4 };
}
