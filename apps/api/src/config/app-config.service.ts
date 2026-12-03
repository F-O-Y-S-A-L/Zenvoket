import { Injectable } from '@nestjs/common';
import pino, { type Logger } from 'pino';
import { loadConfig, parseTrustProxySetting, type zenvoketEnvConfig } from '@zenvoket/config';

@Injectable()
export class AppConfigService {
  private readonly cfg: zenvoketEnvConfig;
  readonly logger: Logger;

  constructor() {
    this.cfg = loadConfig(process.env);
    this.logger = pino({
      level: process.env.LOG_LEVEL || 'info',
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-api-key"]',
          '*.password',
          '*.passwordHash',
          '*.rawKey',
          '*.keyHash',
          '*.signingSecret',
          '*.tokenHash',
          '*.resetToken',
          '*.resetUrl',
          '*.newPassword',
          '*.confirmPassword',
          '*.otp',
          '*.otpHash',
          '*.smtpPass',
          '*.clientSecret',
          '*.codeVerifier',
          '*.providerAccessToken',
        ],
        censor: '[REDACTED]',
      },
    });
  }

  get env(): zenvoketEnvConfig {
    return this.cfg;
  }

  get nodeEnv(): string {
    return this.cfg.nodeEnv;
  }

  get isProd(): boolean {
    return this.cfg.isProd;
  }

  get port(): number {
    return this.cfg.port;
  }

  get appUrl(): string {
    const dyn = (process.env.APP_URL || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
    return dyn || this.cfg.publicUrl || `http://localhost:${this.cfg.port}`;
  }

  get publicUrl(): string {
    return this.appUrl;
  }

  get frontendUrl(): string {
    const dyn = (process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '');
    return dyn || this.cfg.frontendUrl || this.appUrl;
  }

  get corsOrigins(): string[] {
    const set = new Set<string>(this.cfg.corsOrigins);
    const extra = process.env.CORS_ORIGINS;
    if (extra) {
      for (const entry of extra.split(',')) {
        const cleaned = entry.trim().replace(/\/+$/, '');
        if (cleaned) set.add(cleaned);
      }
    }
    try {
      set.add(new URL(this.publicUrl).origin);
    } catch {
      // ignore invalid URL
    }
    return Array.from(set);
  }

  get trustProxy(): boolean | number | string {
    return parseTrustProxySetting(process.env.TRUST_PROXY ?? this.cfg.trustProxy);
  }

  get mongodbUri(): string {
    return this.cfg.mongodbUriConfigured ? this.cfg.mongodbUri : '';
  }

  get mongodbUriConfigured(): boolean {
    return this.cfg.mongodbUriConfigured;
  }

  get mongodbDbName(): string {
    return this.cfg.mongodbDbName;
  }

  get redisUrl(): string {
    return this.cfg.redisUrlConfigured ? this.cfg.redisUrl : '';
  }

  get redisUrlConfigured(): boolean {
    return this.cfg.redisUrlConfigured;
  }

  get jwtAccessSecret(): string {
    return this.cfg.jwtAccessSecret;
  }

  get jwtRefreshSecret(): string {
    return this.cfg.jwtRefreshSecret;
  }

  get apiKeyPepper(): string {
    return this.cfg.apiKeyPepper;
  }

  get signingMasterKey(): string {
    return this.cfg.signingMasterKey;
  }

  get signingKeyVersion(): string {
    return this.cfg.signingKeyVersion;
  }

  get allowHttpWebhooks(): boolean {
    return this.cfg.allowHttpWebhooks;
  }

  get defaultTimeoutMs(): number {
    return this.cfg.defaultTimeoutMs;
  }

  get maxAttempts(): number {
    return this.cfg.maxAttempts;
  }

  get maxPayloadBytes(): number {
    return this.cfg.maxPayloadBytes;
  }

  get retentionDays(): number {
    return this.cfg.retentionDays;
  }

  get accessTokenTtlSeconds(): number {
    return this.cfg.accessTokenTtlSeconds;
  }

  get refreshTokenTtlSeconds(): number {
    return this.cfg.refreshTokenTtlSeconds;
  }

  get smtpHost(): string {
    return this.cfg.smtpHost;
  }

  get smtpPort(): number {
    return this.cfg.smtpPort;
  }

  get smtpSecure(): boolean {
    return this.cfg.smtpSecure;
  }

  get smtpUser(): string {
    return this.cfg.smtpUser;
  }

  get smtpPass(): string {
    return this.cfg.smtpPass;
  }

  get emailFrom(): string {
    return this.cfg.emailFrom;
  }

  get otpExpiryMinutes(): number {
    return this.cfg.otpExpiryMinutes;
  }

  get otpMaxAttempts(): number {
    return this.cfg.otpMaxAttempts;
  }

  get otpResendCooldownSeconds(): number {
    return this.cfg.otpResendCooldownSeconds;
  }

  get googleClientId(): string {
    return (process.env.GOOGLE_CLIENT_ID ?? this.cfg.googleClientId).trim();
  }

  get googleClientSecret(): string {
    return (process.env.GOOGLE_CLIENT_SECRET ?? this.cfg.googleClientSecret).trim();
  }

  get githubClientId(): string {
    return (process.env.GITHUB_CLIENT_ID ?? this.cfg.githubClientId).trim();
  }

  get githubClientSecret(): string {
    return (process.env.GITHUB_CLIENT_SECRET ?? this.cfg.githubClientSecret).trim();
  }

  get serveFrontend(): boolean {
    return process.env.SERVE_FRONTEND === 'true' || this.cfg.serveFrontend;
  }

  get disableDiskStore(): boolean {
    return process.env.zenvoket_DISABLE_DISK_STORE === 'true' || this.cfg.disableDiskStore;
  }

  get enableSwagger(): boolean {
    return process.env.ENABLE_SWAGGER === 'true' || this.cfg.enableSwagger;
  }
}
