import { Injectable } from '@nestjs/common';
import { pino, type Logger } from 'pino';
import {
  loadConfig,
  parseOriginList,
  parseTrustProxySetting,
  resolveRuntimeRoleFlags,
  type ZenvoketEnvConfig,
} from '@zenvoket/config';

@Injectable()
export class AppConfigService {
  private readonly cfg: ZenvoketEnvConfig;
  private readonly roleFlags: ReturnType<typeof resolveRuntimeRoleFlags>;
  readonly logger: Logger;

  constructor() {
    this.cfg = loadConfig(process.env);
    this.roleFlags = resolveRuntimeRoleFlags(process.env);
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

  get env(): HookRelayEnvConfig {
    return this.cfg;
  }

  get nodeEnv(): string {
    return this.cfg.nodeEnv;
  }

  get isProd(): boolean {
    return (process.env.NODE_ENV || this.cfg.nodeEnv) === 'production';
  }

  get isServerless(): boolean {
    return this.roleFlags.isServerless;
  }

  get port(): number {
    return this.cfg.port;
  }

  get appUrl(): string {
    const dyn = (process.env.APP_URL || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
    if (dyn) return dyn;
    if (this.cfg.publicUrl) return this.cfg.publicUrl;
    return this.isProd ? '' : `http://localhost:${this.cfg.port}`;
  }

  get publicUrl(): string {
    return this.appUrl;
  }

  get frontendUrl(): string {
    const dyn = (process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '');
    if (dyn) return dyn;
    if (this.cfg.frontendUrl) return this.cfg.frontendUrl;
    return this.isProd ? '' : this.appUrl;
  }

  get corsOrigins(): string[] {
    return parseOriginList(process.env.CORS_ORIGINS, [
      ...this.cfg.corsOrigins,
      this.publicUrl,
      this.frontendUrl,
    ]);
  }

  get trustedOrigins(): string[] {
    const extras = [
      ...this.cfg.trustedOrigins,
      ...this.corsOrigins,
      this.appUrl,
      this.frontendUrl,
    ];
    if (!this.isProd) {
      extras.push(`http://localhost:${this.port}`, `http://127.0.0.1:${this.port}`);
    }
    const merged = [
      process.env.TRUSTED_ORIGINS || '',
      process.env.CORS_ORIGINS || '',
    ]
      .filter(Boolean)
      .join(',');
    return parseOriginList(merged, extras);
  }

  get trustProxy(): boolean | number | string {
    return parseTrustProxySetting(process.env.TRUST_PROXY ?? this.cfg.trustProxy);
  }

  get serviceRole() {
    return this.roleFlags.serviceRole;
  }

  get enableHttp(): boolean {
    return this.roleFlags.enableHttp;
  }

  get enableWorker(): boolean {
    return this.roleFlags.enableWorker;
  }

  get enableOutbox(): boolean {
    return this.roleFlags.enableOutbox;
  }

  get workerHealthPort(): number {
    return this.cfg.workerHealthPort;
  }

  get outboxHealthPort(): number {
    return this.cfg.outboxHealthPort;
  }

  get workerConcurrency(): number {
    return this.cfg.workerConcurrency;
  }

  get jobLeaseMs(): number {
    return this.cfg.jobLeaseMs;
  }

  get workerPollMs(): number {
    return this.cfg.workerPollMs;
  }

  get outboxPollMs(): number {
    return this.cfg.outboxPollMs;
  }

  get localAgentLeaseMs(): number {
    return this.cfg.localAgentLeaseMs;
  }

  get maxOutboxAttempts(): number {
    return this.cfg.maxOutboxAttempts;
  }

  get mongodbUri(): string {
    return (process.env.MONGODB_URI?.trim() || (this.cfg.mongodbUriConfigured ? this.cfg.mongodbUri : ''));
  }

  get mongodbUriConfigured(): boolean {
    return Boolean(this.mongodbUri);
  }

  get mongodbDbName(): string {
    return process.env.MONGODB_DB_NAME?.trim() || this.cfg.mongodbDbName;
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
    return process.env.HOOKRELAY_DISABLE_DISK_STORE === 'true' || this.cfg.disableDiskStore;
  }

  get enableSwagger(): boolean {
    return process.env.ENABLE_SWAGGER === 'true' || this.cfg.enableSwagger;
  }

  get enableSourceExport(): boolean {
    if (this.isProd) return false;
    const raw = process.env.ENABLE_SOURCE_EXPORT?.trim().toLowerCase();
    if (raw === 'true' || raw === '1') return true;
    if (raw === 'false' || raw === '0') return false;
    return this.cfg.enableSourceExport;
  }

  get sourceExportToken(): string {
    if (this.isProd) return '';
    return (process.env.SOURCE_EXPORT_TOKEN ?? this.cfg.sourceExportToken).trim();
  }
}
