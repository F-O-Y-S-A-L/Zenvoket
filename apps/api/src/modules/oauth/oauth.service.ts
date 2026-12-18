import crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { constantTimeEqual, CryptoService } from '../../common/crypto.service.js';
import { ConflictError, OAuthError, OtpVerificationError } from '../../common/errors.js';
import type {
  OAuthProvider,
  OAuthStatePurpose,
  UserDoc,
  WorkspaceDoc,
  WorkspaceRole,
} from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';

export interface NormalizedOAuthProfile {
  provider: OAuthProvider;
  providerUserId: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export interface OAuthProviderExchangeAdapter {
  exchangeCodeForProfile(params: {
    provider: OAuthProvider;
    code: string;
    redirectUri: string;
    codeVerifier?: string;
  }): Promise<NormalizedOAuthProfile>;
}

const STATE_TTL_MS = 10 * 60_000;
const EXCHANGE_TICKET_TTL_MS = 60_000;
const REAUTH_CHALLENGE_TTL_MS = 5 * 60_000;

function base64UrlSha256(input: string): string {
  return crypto.createHash('sha256').update(input).digest('base64url');
}

function normalizeExactHttpOrigin(raw: string): string | null {
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (!cleaned || cleaned === '*' || cleaned.includes('*')) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

@Injectable()
export class OAuthService {
  private adapter: OAuthProviderExchangeAdapter;

  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(DatabaseService) private readonly db: DatabaseService
  ) {
    this.adapter = this.createDefaultAdapter();
  }

  private getProviderCredentials(provider: OAuthProvider): { clientId: string; clientSecret: string } {
    if (provider === 'google') {
      return {
        clientId: this.config.googleClientId,
        clientSecret: this.config.googleClientSecret,
      };
    }
    return {
      clientId: this.config.githubClientId,
      clientSecret: this.config.githubClientSecret,
    };
  }

  isTrustedOrigin(origin: string): boolean {
    const normalized = normalizeExactHttpOrigin(origin);
    if (!normalized) return false;
    return this.config.trustedOrigins.includes(normalized);
  }

  getFallbackTargetOrigin(): string {
    const fromFrontend = normalizeExactHttpOrigin(this.config.frontendUrl);
    if (fromFrontend && this.isTrustedOrigin(fromFrontend)) {
      return fromFrontend;
    }
    const fromApp = normalizeExactHttpOrigin(this.config.appUrl);
    if (fromApp && this.isTrustedOrigin(fromApp)) {
      return fromApp;
    }
    if (this.config.trustedOrigins.length > 0) {
      return this.config.trustedOrigins[0];
    }
    return `http://localhost:${this.config.port}`;
  }

  private resolveValidatedOrigins(clientOrigin?: string): {
    targetOrigin: string;
    apiBaseUrl: string;
  } {
    let targetOrigin: string;
    if (clientOrigin !== undefined && clientOrigin.trim() !== '') {
      const normalized = normalizeExactHttpOrigin(clientOrigin);
      if (!normalized || !this.isTrustedOrigin(normalized)) {
        throw new OAuthError(
          400,
          'UntrustedOrigin',
          'The provided OAuth origin is not in the configured trusted origins list.'
        );
      }
      targetOrigin = normalized;
    } else {
      targetOrigin = this.getFallbackTargetOrigin();
    }

    const explicitApiUrl = (process.env.APP_URL || process.env.PUBLIC_URL || '')
      .trim()
      .replace(/\/+$/, '');
    if (explicitApiUrl) {
      const normalizedApi = normalizeExactHttpOrigin(explicitApiUrl);
      if (normalizedApi) {
        return { targetOrigin, apiBaseUrl: normalizedApi };
      }
    }

    const configuredApi = normalizeExactHttpOrigin(this.config.appUrl);
    const defaultLocalOrigin = `http://localhost:${this.config.port}`;
    const apiBaseUrl =
      !explicitApiUrl && targetOrigin && (!configuredApi || configuredApi === defaultLocalOrigin)
        ? targetOrigin
        : configuredApi || targetOrigin;

    return { targetOrigin, apiBaseUrl };
  }

  private createDefaultAdapter(): OAuthProviderExchangeAdapter {
    const getCreds = (provider: OAuthProvider) => this.getProviderCredentials(provider);
    return {
      async exchangeCodeForProfile({ provider, code, redirectUri, codeVerifier }) {
        const { clientId, clientSecret } = getCreds(provider);
        if (!clientId || !clientSecret) {
          throw new OAuthError(
            503,
            'OAuthNotConfigured',
            `${provider === 'google' ? 'Google' : 'GitHub'} OAuth is not configured on this server.`
          );
        }

        if (provider === 'google') {
          const tokenBody = new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            code,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
          });
          if (codeVerifier) {
            tokenBody.set('code_verifier', codeVerifier);
          }

          const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
            body: tokenBody.toString(),
            signal: AbortSignal.timeout(10_000),
          });

          const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
            access_token?: string;
            error?: string;
            error_description?: string;
          };
          if (!tokenRes.ok || !tokenJson.access_token) {
            throw new OAuthError(
              401,
              'OAuthTokenExchangeFailed',
              tokenJson.error_description ||
                'Google authentication could not be completed. Please try again.'
            );
          }

          const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
            headers: { Authorization: `Bearer ${tokenJson.access_token}`, Accept: 'application/json' },
            signal: AbortSignal.timeout(10_000),
          });
          const profileJson = (await profileRes.json().catch(() => ({}))) as {
            sub?: string;
            email?: string;
            email_verified?: boolean;
            name?: string;
          };

          if (!profileRes.ok || !profileJson.sub || !profileJson.email) {
            throw new OAuthError(
              401,
              'OAuthProfileFetchFailed',
              'Unable to retrieve your Google profile information.'
            );
          }
          if (!profileJson.email_verified) {
            throw new OAuthError(
              400,
              'UnverifiedEmail',
              'Your Google account email address must be verified to sign in.'
            );
          }

          return {
            provider: 'google',
            providerUserId: String(profileJson.sub),
            email: profileJson.email.toLowerCase().trim(),
            name: (profileJson.name || profileJson.email.split('@')[0] || 'Google User').trim(),
            emailVerified: true,
          };
        }

        const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'Zenvoket-OAuth',
          },
          body: JSON.stringify({
            client_id: clientId,
            client_secret: clientSecret,
            code,
            redirect_uri: redirectUri,
          }),
          signal: AbortSignal.timeout(10_000),
        });

        const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
          access_token?: string;
          error?: string;
          error_description?: string;
        };
        if (!tokenRes.ok || !tokenJson.access_token || tokenJson.error) {
          throw new OAuthError(
            401,
            'OAuthTokenExchangeFailed',
            tokenJson.error_description ||
              'GitHub authentication could not be completed. Please try again.'
          );
        }

        const ghHeaders = {
          Authorization: `Bearer ${tokenJson.access_token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Zenvoket-OAuth',
        };
        const [userRes, emailsRes] = await Promise.all([
          fetch('https://api.github.com/user', { headers: ghHeaders, signal: AbortSignal.timeout(10_000) }),
          fetch('https://api.github.com/user/emails', {
            headers: ghHeaders,
            signal: AbortSignal.timeout(10_000),
          }),
        ]);

        const userJson = (await userRes.json().catch(() => ({}))) as {
          id?: number | string;
          login?: string;
          name?: string | null;
          email?: string | null;
        };
        if (!userRes.ok || userJson.id === undefined || userJson.id === null) {
          throw new OAuthError(
            401,
            'OAuthProfileFetchFailed',
            'Unable to retrieve your GitHub account profile.'
          );
        }

        const emailsList = emailsRes.ok
          ? ((await emailsRes.json().catch(() => [])) as Array<{
              email?: string;
              verified?: boolean;
              primary?: boolean;
            }>)
          : [];

        const selectedEmail =
          emailsList.find((e) => e.verified === true && e.primary === true && typeof e.email === 'string') ||
          emailsList.find((e) => e.verified === true && typeof e.email === 'string');

        if (!selectedEmail?.email) {
          throw new OAuthError(
            400,
            'UnverifiedEmail',
            'Your GitHub account must have a verified email address to sign in.'
          );
        }

        const cleanEmail = selectedEmail.email.toLowerCase().trim();
        const displayName = (
          userJson.name ||
          userJson.login ||
          cleanEmail.split('@')[0] ||
          'GitHub User'
        ).trim();

        return {
          provider: 'github',
          providerUserId: String(userJson.id),
          email: cleanEmail,
          name: displayName,
          emailVerified: true,
        };
      },
    };
  }

  setAdapterForTesting(adapter: OAuthProviderExchangeAdapter | null): void {
    this.adapter = adapter || this.createDefaultAdapter();
  }

  resetForTesting(): void {
    this.adapter = this.createDefaultAdapter();
  }

  getProviderAvailability(): {
    google: { configured: boolean; callbackPath: string };
    github: { configured: boolean; callbackPath: string };
  } {
    const g = this.getProviderCredentials('google');
    const gh = this.getProviderCredentials('github');
    return {
      google: {
        configured: Boolean(g.clientId && g.clientSecret),
        callbackPath: '/api/v1/auth/oauth/google/callback',
      },
      github: {
        configured: Boolean(gh.clientId && gh.clientSecret),
        callbackPath: '/api/v1/auth/oauth/github/callback',
      },
    };
  }

  async createAuthorizationUrl(params: {
    provider: OAuthProvider;
    clientOrigin?: string;
    purpose?: OAuthStatePurpose;
    userId?: string;
    stateNonce?: string;
  }): Promise<{
    url: string;
    provider: OAuthProvider;
    redirectUri: string;
    state: string;
    targetOrigin: string;
    purpose: OAuthStatePurpose;
  }> {
    const { provider } = params;
    const purpose: OAuthStatePurpose = params.purpose || 'login';
    const { clientId, clientSecret } = this.getProviderCredentials(provider);
    if (!clientId || !clientSecret) {
      const label = provider === 'google' ? 'Google' : 'GitHub';
      const envPrefix = provider === 'google' ? 'GOOGLE' : 'GITHUB';
      throw new OAuthError(
        503,
        'OAuthNotConfigured',
        `${label} OAuth is not configured. Set ${envPrefix}_CLIENT_ID and ${envPrefix}_CLIENT_SECRET environment variables.`
      );
    }

    if (purpose === 'delete_reauth') {
      if (!params.userId) {
        throw new OAuthError(401, 'Unauthorized', 'Authenticated user required for re-authentication.');
      }
      const user = await this.db.findUserById(params.userId);
      if (!user || user.deletionStatus === 'deleting' || this.db.isUserRevokedOrDeleting(user.id)) {
        throw new OAuthError(401, 'Unauthorized', 'User account is not active.');
      }
    }

    const { targetOrigin, apiBaseUrl } = this.resolveValidatedOrigins(params.clientOrigin);
    const redirectUri = `${apiBaseUrl}/api/v1/auth/oauth/${provider}/callback`;
    const state = crypto.randomBytes(32).toString('base64url');
    const stateHash = this.cryptoService.hashOpaqueToken(state);
    const codeVerifier = provider === 'google' ? crypto.randomBytes(32).toString('base64url') : null;
    const nonceHash = params.stateNonce ? this.cryptoService.hashOpaqueToken(params.stateNonce) : null;
    const expiresAt = new Date(Date.now() + STATE_TTL_MS).toISOString();

    await this.db.createOAuthState({
      stateHash,
      provider,
      purpose,
      userId: params.userId || null,
      redirectUri,
      targetOrigin,
      codeVerifier,
      nonceHash,
      expiresAt,
    });

    if (provider === 'google') {
      const query = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        code_challenge: base64UrlSha256(codeVerifier!),
        code_challenge_method: 'S256',
        access_type: 'online',
        prompt: 'select_account',
      });
      return {
        url: `https://accounts.google.com/o/oauth2/v2/auth?${query.toString()}`,
        provider,
        redirectUri,
        state,
        targetOrigin,
        purpose,
      };
    }

    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'read:user user:email',
      state,
    });
    return {
      url: `https://github.com/login/oauth/authorize?${query.toString()}`,
      provider,
      redirectUri,
      state,
      targetOrigin,
      purpose,
    };
  }

  async completeCallback(params: {
    provider: OAuthProvider;
    code?: string;
    state?: string;
    providerError?: string;
    providerErrorDescription?: string;
    stateNonceCookie?: string;
    userAgent: string;
    ipAddress: string;
    correlationId: string;
  }): Promise<{
    purpose: OAuthStatePurpose;
    targetOrigin: string;
    exchangeCode: string;
    refreshToken?: string;
    user: UserDoc;
    workspaces?: Array<WorkspaceDoc & { role: WorkspaceRole }>;
    isNewUser: boolean;
  }> {
    const stateRecord = params.state
      ? await this.db.consumeOAuthState(
          this.cryptoService.hashOpaqueToken(params.state),
          params.provider
        )
      : null;
    const safeTargetOrigin =
      stateRecord && this.isTrustedOrigin(stateRecord.targetOrigin)
        ? stateRecord.targetOrigin
        : this.getFallbackTargetOrigin();

    if (params.providerError) {
      const desc =
        params.providerError === 'access_denied'
          ? 'Sign-in was cancelled before authorization completed.'
          : params.providerErrorDescription || 'OAuth authorization was declined by the provider.';
      throw new OAuthError(400, 'OAuthAccessDenied', desc, safeTargetOrigin);
    }

    if (!params.state || !params.code) {
      throw new OAuthError(
        400,
        'InvalidOAuthCallback',
        'Missing authorization code or state parameter.',
        safeTargetOrigin
      );
    }

    if (!stateRecord) {
      throw new OAuthError(
        400,
        'InvalidOAuthState',
        'OAuth session expired or invalid. Please start sign-in again.',
        safeTargetOrigin
      );
    }

    if (params.stateNonceCookie) {
      const incomingNonceHash = this.cryptoService.hashOpaqueToken(params.stateNonceCookie);
      if (!stateRecord.nonceHash || !constantTimeEqual(incomingNonceHash, stateRecord.nonceHash)) {
        throw new OAuthError(
          400,
          'InvalidOAuthState',
          'OAuth browser session verification failed. Please try again.',
          safeTargetOrigin
        );
      }
    }

    let profile: NormalizedOAuthProfile;
    try {
      profile = await this.adapter.exchangeCodeForProfile({
        provider: params.provider,
        code: params.code,
        redirectUri: stateRecord.redirectUri,
        codeVerifier: stateRecord.codeVerifier || undefined,
      });
    } catch (err) {
      if (err instanceof OAuthError && !err.targetOrigin) {
        throw new OAuthError(err.statusCode, err.code, err.message, safeTargetOrigin);
      }
      throw err;
    }

    if (!profile.emailVerified) {
      throw new OAuthError(
        400,
        'UnverifiedEmail',
        'Your OAuth provider account email address must be verified to sign in.',
        safeTargetOrigin
      );
    }

    if (stateRecord.purpose === 'delete_reauth') {
      if (!stateRecord.userId) {
        throw new OAuthError(
          400,
          'InvalidOAuthState',
          'Missing user context for OAuth re-authentication.',
          safeTargetOrigin
        );
      }
      const user = await this.db.findUserById(stateRecord.userId);
      if (!user || user.deletionStatus === 'deleting' || this.db.isUserRevokedOrDeleting(user.id)) {
        throw new OAuthError(401, 'Unauthorized', 'User account is no longer active.', safeTargetOrigin);
      }

      const linkedIdentities = (user.oauthProviders || []).filter(
        (p) => p.provider === params.provider
      );
      if (linkedIdentities.length > 0) {
        const matchesLinked = linkedIdentities.some(
          (p) => p.providerUserId === profile.providerUserId
        );
        if (!matchesLinked) {
          throw new OAuthError(
            403,
            'OAuthIdentityMismatch',
            'Re-authentication must be completed using the OAuth account linked to your profile.',
            safeTargetOrigin
          );
        }
      } else if (profile.email.toLowerCase().trim() !== user.email.toLowerCase().trim()) {
        throw new OAuthError(
          403,
          'OAuthIdentityMismatch',
          'The verified OAuth email does not match your Zenvoket account.',
          safeTargetOrigin
        );
      }

      const exchangeCode = crypto.randomBytes(24).toString('base64url');
      await this.db.createOAuthExchangeTicket({
        ticketHash: this.cryptoService.hashOpaqueToken(exchangeCode),
        purpose: 'delete_reauth',
        provider: params.provider,
        userId: user.id,
        accessToken: null,
        refreshToken: null,
        isNewUser: false,
        expiresAt: new Date(Date.now() + EXCHANGE_TICKET_TTL_MS).toISOString(),
      });

      this.config.logger.info(
        { provider: params.provider, purpose: 'delete_reauth', correlationId: params.correlationId },
        'OAuth re-authentication completed'
      );

      return {
        purpose: 'delete_reauth',
        targetOrigin: safeTargetOrigin,
        exchangeCode,
        user,
        isNewUser: false,
      };
    }

    let accountResult: Awaited<ReturnType<DatabaseService['findOrCreateOAuthUser']>>;
    try {
      accountResult = await this.db.findOrCreateOAuthUser(profile);
    } catch (err) {
      if (err instanceof ConflictError) {
        throw new OAuthError(409, 'OAuthAccountConflict', err.message, safeTargetOrigin);
      }
      if (err instanceof OtpVerificationError) {
        throw new OAuthError(err.statusCode, err.code, err.message, safeTargetOrigin);
      }
      throw err;
    }

    const { user, workspace, workspaces, isNewUser } = accountResult;

    const familyId = `fam_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const tokenId = `rt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const refreshToken = this.cryptoService.signRefreshToken(user.id, familyId, tokenId);

    await this.db.createRefreshToken({
      id: tokenId,
      userId: user.id,
      familyId,
      tokenHash: this.cryptoService.hashOpaqueToken(refreshToken),
      userAgent: params.userAgent,
      ipAddress: params.ipAddress,
      expiresAt: new Date(Date.now() + this.config.refreshTokenTtlSeconds * 1000).toISOString(),
    });

    const accessToken = this.cryptoService.signAccessToken(user.id, user.email);

    await this.db.appendAuditLog({
      workspaceId: workspace.id,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: isNewUser ? 'user.registered_oauth' : 'user.logged_in_oauth',
      resourceType: isNewUser ? 'user' : 'session',
      resourceId: isNewUser ? user.id : tokenId,
      correlationId: params.correlationId,
      metadata: {
        provider: params.provider,
        workspaceId: workspace.id,
        emailVerified: true,
      },
    });

    const exchangeCode = crypto.randomBytes(24).toString('base64url');
    await this.db.createOAuthExchangeTicket({
      ticketHash: this.cryptoService.hashOpaqueToken(exchangeCode),
      purpose: 'login',
      provider: params.provider,
      userId: user.id,
      accessToken,
      refreshToken,
      isNewUser,
      expiresAt: new Date(Date.now() + EXCHANGE_TICKET_TTL_MS).toISOString(),
    });

    this.config.logger.info(
      { provider: params.provider, isNewUser, correlationId: params.correlationId },
      'OAuth authentication completed'
    );

    return {
      purpose: 'login',
      targetOrigin: safeTargetOrigin,
      exchangeCode,
      refreshToken,
      user,
      workspaces,
      isNewUser,
    };
  }

  async consumeExchangeCode(exchangeCode: string): Promise<{
    user: {
      id: string;
      email: string;
      name: string;
      emailVerified: boolean;
      emailVerifiedAt?: string | null;
      hasPassword: boolean;
      oauthProviders: Array<{ provider: OAuthProvider; linkedAt: string }>;
      createdAt: string;
    };
    accessToken: string;
    refreshToken: string;
    defaultWorkspace: WorkspaceDoc & { role: WorkspaceRole };
    workspaces: Array<WorkspaceDoc & { role: WorkspaceRole }>;
    isNewUser: boolean;
  }> {
    const ticket = await this.db.consumeOAuthExchangeTicket(
      this.cryptoService.hashOpaqueToken(exchangeCode),
      'login'
    );

    if (!ticket || !ticket.accessToken || !ticket.refreshToken) {
      throw new OAuthError(401, 'InvalidOAuthExchange', 'OAuth sign-in ticket is invalid or expired.');
    }

    const activeUser = await this.db.findUserById(ticket.userId);
    if (
      !activeUser ||
      activeUser.deletionStatus === 'deleting' ||
      this.db.isUserRevokedOrDeleting(activeUser.id)
    ) {
      throw new OAuthError(401, 'Unauthorized', 'User account is no longer active.');
    }

    const workspaces = await this.db.listWorkspacesForUser(activeUser.id);
    if (workspaces.length === 0) {
      throw new OAuthError(401, 'Unauthorized', 'No active workspaces found for user.');
    }

    return {
      user: {
        id: activeUser.id,
        email: activeUser.email,
        name: activeUser.name,
        emailVerified: activeUser.emailVerified,
        emailVerifiedAt: activeUser.emailVerifiedAt,
        hasPassword: !activeUser.passwordHash.startsWith('!'),
        oauthProviders: (activeUser.oauthProviders || []).map((p) => ({
          provider: p.provider,
          linkedAt: p.linkedAt,
        })),
        createdAt: activeUser.createdAt,
      },
      accessToken: ticket.accessToken,
      refreshToken: ticket.refreshToken,
      defaultWorkspace: workspaces[0],
      workspaces,
      isNewUser: ticket.isNewUser,
    };
  }

  async consumeReauthExchangeCode(
    exchangeCode: string,
    expectedUserId: string
  ): Promise<{
    reauthToken: string;
    provider: OAuthProvider;
    expiresAt: string;
  }> {
    const ticket = await this.db.consumeOAuthExchangeTicket(
      this.cryptoService.hashOpaqueToken(exchangeCode),
      'delete_reauth'
    );

    if (!ticket || ticket.userId !== expectedUserId) {
      throw new OAuthError(
        401,
        'InvalidOAuthExchange',
        'OAuth re-authentication ticket is invalid or expired.'
      );
    }

    const activeUser = await this.db.findUserById(expectedUserId);
    if (
      !activeUser ||
      activeUser.deletionStatus === 'deleting' ||
      this.db.isUserRevokedOrDeleting(activeUser.id)
    ) {
      throw new OAuthError(401, 'Unauthorized', 'User account is no longer active.');
    }

    const reauthToken = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + REAUTH_CHALLENGE_TTL_MS).toISOString();
    await this.db.createAccountDeletionOAuthReauthChallenge({
      userId: expectedUserId,
      provider: ticket.provider,
      secretHash: this.cryptoService.hashOpaqueToken(reauthToken),
      expiresAt,
    });

    return {
      reauthToken,
      provider: ticket.provider,
      expiresAt,
    };
  }
}
