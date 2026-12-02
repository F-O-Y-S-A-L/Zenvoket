import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from './config.ts';

export interface EncryptedSecret {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  jti: string;
  type: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  familyId: string;
  tokenId: string;
  type: 'refresh';
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function hashOpaqueToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHmac('sha256', config.apiKeyPepper).update(rawKey).digest('hex');
}

export function generateApiKey(): { rawKey: string; keyPrefix: string; keyHash: string } {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `hr_live_${randomPart}`;
  const keyPrefix = rawKey.slice(0, 15);
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function generateSigningSecret(): string {
  return `whsec_${crypto.randomBytes(24).toString('base64url')}`;
}

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generateNumericOtp(digits = 6): string {
  const max = 10 ** digits;
  return crypto.randomInt(0, max).toString().padStart(digits, '0');
}

export function hashRegistrationOtp(email: string, otp: string): string {
  const normalizedEmail = email.toLowerCase().trim();
  const normalizedOtp = otp.trim();
  return crypto
    .createHmac('sha256', config.apiKeyPepper)
    .update(`hookrelay:reg_otp:v1:${normalizedEmail}:${normalizedOtp}`)
    .digest('hex');
}

export function verifyRegistrationOtp(email: string, otp: string, expectedHash: string): boolean {
  const candidateHash = hashRegistrationOtp(email, otp);
  return constantTimeEqual(candidateHash, expectedHash);
}

function deriveEncryptionKey(keyVersion: string): Buffer {
  return crypto.createHmac('sha256', config.signingMasterKey).update(`hookrelay-enc-${keyVersion}`).digest();
}

export function encryptSigningSecret(
  plaintext: string,
  keyVersion = config.signingKeyVersion
): EncryptedSecret {
  const key = deriveEncryptionKey(keyVersion);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion,
  };
}

export function decryptSigningSecret(encrypted: EncryptedSecret): string {
  const key = deriveEncryptionKey(encrypted.keyVersion);
  const iv = Buffer.from(encrypted.iv, 'base64');
  const authTag = Buffer.from(encrypted.authTag, 'base64');
  const ciphertext = Buffer.from(encrypted.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function signWebhookPayload(params: {
  secret: string;
  previousSecret?: string | null;
  timestamp: number;
  eventId: string;
  eventType: string;
  rawBody: string;
}): string {
  const canonical = `${params.timestamp}.${params.eventId}.${params.eventType}.${params.rawBody}`;
  const primarySig = crypto.createHmac('sha256', params.secret).update(canonical).digest('hex');
  if (params.previousSecret) {
    const prevSig = crypto.createHmac('sha256', params.previousSecret).update(canonical).digest('hex');
    return `t=${params.timestamp},v1=${primarySig},v1_prev=${prevSig}`;
  }
  return `t=${params.timestamp},v1=${primarySig}`;
}

export function verifyWebhookSignature(params: {
  secrets: string[];
  signatureHeader: string;
  timestampHeader: string;
  eventId: string;
  eventType: string;
  rawBody: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): { valid: boolean; reason?: string } {
  const tolerance = params.toleranceSeconds ?? 300;
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ts = Number(params.timestampHeader);
  if (!Number.isFinite(ts) || ts <= 0) {
    return { valid: false, reason: 'Invalid timestamp header' };
  }
  if (Math.abs(now - ts) > tolerance) {
    return { valid: false, reason: 'Timestamp outside replay tolerance window' };
  }
  const parts = Object.fromEntries(
    params.signatureHeader.split(',').map((segment) => {
      const idx = segment.indexOf('=');
      return idx > 0 ? [segment.slice(0, idx).trim(), segment.slice(idx + 1).trim()] : [segment, ''];
    })
  );
  const headerTs = Number(parts.t);
  if (headerTs !== ts) {
    return { valid: false, reason: 'Signature timestamp mismatch' };
  }
  const candidates = [parts.v1, parts.v1_prev].filter(Boolean);
  if (candidates.length === 0) {
    return { valid: false, reason: 'Missing v1 signature' };
  }
  const canonical = `${ts}.${params.eventId}.${params.eventType}.${params.rawBody}`;
  for (const secret of params.secrets) {
    const expected = crypto.createHmac('sha256', secret).update(canonical).digest('hex');
    const expectedBuf = Buffer.from(expected, 'hex');
    for (const cand of candidates) {
      if (!/^[0-9a-fA-F]+$/.test(cand) || cand.length !== expected.length) continue;
      const candBuf = Buffer.from(cand, 'hex');
      if (candBuf.length === expectedBuf.length && crypto.timingSafeEqual(expectedBuf, candBuf)) {
        return { valid: true };
      }
    }
  }
  return { valid: false, reason: 'HMAC signature mismatch' };
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signAccessToken(userId: string, email: string): string {
  const payload: AccessTokenPayload = {
    sub: userId,
    email,
    jti: crypto.randomUUID(),
    type: 'access',
  };
  return jwt.sign(payload, config.jwtAccessSecret, { expiresIn: config.accessTokenTtlSeconds });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, config.jwtAccessSecret) as AccessTokenPayload;
  if (decoded.type !== 'access') {
    throw new Error('Invalid token type');
  }
  return decoded;
}

export function signRefreshToken(userId: string, familyId: string, tokenId: string): string {
  const payload: RefreshTokenPayload = {
    sub: userId,
    familyId,
    tokenId,
    type: 'refresh',
  };
  return jwt.sign(payload, config.jwtRefreshSecret, { expiresIn: config.refreshTokenTtlSeconds });
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const decoded = jwt.verify(token, config.jwtRefreshSecret) as RefreshTokenPayload;
  if (decoded.type !== 'refresh') {
    throw new Error('Invalid refresh token type');
  }
  return decoded;
}
