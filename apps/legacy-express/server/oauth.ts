import crypto from 'node:crypto';
import { config, logger } from './config.ts';
import { hashOpaqueToken, signAccessToken, signRefreshToken } from './crypto.ts';
import { ConflictError, OtpVerificationError, store } from './store.ts';
import type { OAuthProvider, UserDoc, WorkspaceDoc, WorkspaceRole } from './types.ts';

export class OAuthError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'OAuthError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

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

interface PendingOAuthState {
  provider: OAuthProvider;
  redirectUri: string;
  codeVerifier?: string;
  expiresAtMs: number;
}

interface PendingOAuthExchangeTicket {
  user: UserDoc;
  accessToken: string;
  refreshToken: string;
  workspaces: Array<WorkspaceDoc & { role: WorkspaceRole }>;
  isNewUser: boolean;
  expiresAtMs: number;
}

const STATE_TTL_MS = 10 * 60_000;
const EXCHANGE_TICKET_TTL_MS = 60_000;
const MAX_PENDING_ENTRIES = 5_000;

function base64UrlSha256(input: string): string {
  return crypto.createHash('sha256').update(input).digest('base64url');
}

function getProviderCredentials(provider: OAuthProvider): { clientId: string; clientSecret: string } {
  if (provider === 'google') {
    const clientId = (process.env.GOOGLE_CLIENT_ID || config.googleClientId || '').trim();
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || config.googleClientSecret || '').trim();
    return { clientId, clientSecret };
  }
  const clientId = (process.env.GITHUB_CLIENT_ID || config.githubClientId || '').trim();
  const clientSecret = (process.env.GITHUB_CLIENT_SECRET || config.githubClientSecret || '').trim();
  return { clientId, clientSecret };
}

function resolveSafeBaseUrl(clientOrigin?: string): string {
  const envAppUrl = (process.env.APP_URL || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (envAppUrl) {
    return envAppUrl;
  }
  if (clientOrigin) {
    try {
      const parsed = new URL(clientOrigin);
      const isAllowedLocal =
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      const isAllowedPreview =
        parsed.protocol === 'https:' && parsed.hostname.endsWith('.run.app');
      if (isAllowedLocal || isAllowedPreview) {
        return parsed.origin;
      }
    } catch {
      // ignore invalid clientOrigin
    }
  }
  return config.appUrl;
}

const defaultProviderExchangeAdapter: OAuthProviderExchangeAdapter = {
  async exchangeCodeForProfile({ provider, code, redirectUri, codeVerifier }) {
    const { clientId, clientSecret } = getProviderCredentials(provider);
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
          tokenJson.error_description || 'Google authentication could not be completed. Please try again.'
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
        'User-Agent': 'HookRelay-OAuth',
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
        tokenJson.error_description || 'GitHub authentication could not be completed. Please try again.'
      );
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'HookRelay-OAuth',
    };
    const [userRes, emailsRes] = await Promise.all([
      fetch('https://api.github.com/user', { headers: ghHeaders, signal: AbortSignal.timeout(10_000) }),
      fetch('https://api.github.com/user/emails', { headers: ghHeaders, signal: AbortSignal.timeout(10_000) }),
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
    const displayName = (userJson.name || userJson.login || cleanEmail.split('@')[0] || 'GitHub User').trim();

    return {
      provider: 'github',
      providerUserId: String(userJson.id),
      email: cleanEmail,
      name: displayName,
      emailVerified: true,
    };
  },
};

export class OAuthService {
  private pendingStates = new Map<string, PendingOAuthState>();
  private exchangeTickets = new Map<string, PendingOAuthExchangeTicket>();
  private adapter: OAuthProviderExchangeAdapter = defaultProviderExchangeAdapter;

  setAdapterForTesting(adapter: OAuthProviderExchangeAdapter | null): void {
    this.adapter = adapter || defaultProviderExchangeAdapter;
  }

  resetForTesting(): void {
    this.pendingStates.clear();
    this.exchangeTickets.clear();
    this.adapter = defaultProviderExchangeAdapter;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [key, value] of this.pendingStates.entries()) {
      if (value.expiresAtMs <= now) this.pendingStates.delete(key);
    }
    for (const [key, value] of this.exchangeTickets.entries()) {
      if (value.expiresAtMs <= now) this.exchangeTickets.delete(key);
    }
    while (this.pendingStates.size >= MAX_PENDING_ENTRIES) {
      const oldest = this.pendingStates.keys().next().value;
      if (!oldest) break;
      this.pendingStates.delete(oldest);
    }
    while (this.exchangeTickets.size >= MAX_PENDING_ENTRIES) {
      const oldest = this.exchangeTickets.keys().next().value;
      if (!oldest) break;
      this.exchangeTickets.delete(oldest);
    }
  }

  getProviderAvailability(): {
    google: { configured: boolean; callbackPath: string };
    github: { configured: boolean; callbackPath: string };
  } {
    const g = getProviderCredentials('google');
    const gh = getProviderCredentials('github');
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

  createAuthorizationUrl(params: { provider: OAuthProvider; clientOrigin?: string }): {
    url: string;
    provider: OAuthProvider;
    redirectUri: string;
    state: string;
  } {
    this.pruneExpired();
    const { provider } = params;
    const { clientId, clientSecret } = getProviderCredentials(provider);
    if (!clientId || !clientSecret) {
      const label = provider === 'google' ? 'Google' : 'GitHub';
      const envPrefix = provider === 'google' ? 'GOOGLE' : 'GITHUB';
      throw new OAuthError(
        503,
        'OAuthNotConfigured',
        `${label} OAuth is not configured. Set ${envPrefix}_CLIENT_ID and ${envPrefix}_CLIENT_SECRET environment variables.`
      );
    }

    const baseUrl = resolveSafeBaseUrl(params.clientOrigin);
    const redirectUri = `${baseUrl}/api/v1/auth/oauth/${provider}/callback`;
    const state = crypto.randomBytes(32).toString('base64url');
    const codeVerifier = provider === 'google' ? crypto.randomBytes(32).toString('base64url') : undefined;

    this.pendingStates.set(state, {
      provider,
      redirectUri,
      codeVerifier,
      expiresAtMs: Date.now() + STATE_TTL_MS,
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
    };
  }

  async completeCallback(params: {
    provider: OAuthProvider;
    code?: string;
    state?: string;
    providerError?: string;
    providerErrorDescription?: string;
    userAgent: string;
    ipAddress: string;
    correlationId: string;
  }): Promise<{
    exchangeCode: string;
    refreshToken: string;
    user: UserDoc;
    workspaces: Array<WorkspaceDoc & { role: WorkspaceRole }>;
    isNewUser: boolean;
  }> {
    this.pruneExpired();

    if (params.providerError) {
      const desc =
        params.providerError === 'access_denied'
          ? 'Sign-in was cancelled before authorization completed.'
          : params.providerErrorDescription || 'OAuth authorization was declined by the provider.';
      throw new OAuthError(400, 'OAuthAccessDenied', desc);
    }

    if (!params.state || !params.code) {
      throw new OAuthError(400, 'InvalidOAuthCallback', 'Missing authorization code or state parameter.');
    }

    const stateRecord = this.pendingStates.get(params.state);
    this.pendingStates.delete(params.state);

    if (!stateRecord || stateRecord.expiresAtMs <= Date.now() || stateRecord.provider !== params.provider) {
      throw new OAuthError(
        400,
        'InvalidOAuthState',
        'OAuth session expired or invalid. Please start sign-in again.'
      );
    }

    const profile = await this.adapter.exchangeCodeForProfile({
      provider: params.provider,
      code: params.code,
      redirectUri: stateRecord.redirectUri,
      codeVerifier: stateRecord.codeVerifier,
    });

    if (!profile.emailVerified) {
      throw new OAuthError(
        400,
        'UnverifiedEmail',
        'Your OAuth provider account email address must be verified to sign in.'
      );
    }

    let accountResult: Awaited<ReturnType<typeof store.findOrCreateOAuthUser>>;
    try {
      accountResult = await store.findOrCreateOAuthUser(profile);
    } catch (err) {
      if (err instanceof ConflictError) {
        throw new OAuthError(409, 'OAuthAccountConflict', err.message);
      }
      if (err instanceof OtpVerificationError) {
        throw new OAuthError(err.statusCode, err.code, err.message);
      }
      throw err;
    }

    const { user, workspace, workspaces, isNewUser } = accountResult;

    const familyId = `fam_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const tokenId = `rt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const refreshToken = signRefreshToken(user.id, familyId, tokenId);

    await store.createRefreshToken({
      id: tokenId,
      userId: user.id,
      familyId,
      tokenHash: hashOpaqueToken(refreshToken),
      userAgent: params.userAgent,
      ipAddress: params.ipAddress,
      expiresAt: new Date(Date.now() + config.refreshTokenTtlSeconds * 1000).toISOString(),
    });

    const accessToken = signAccessToken(user.id, user.email);

    await store.appendAuditLog({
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
    this.exchangeTickets.set(exchangeCode, {
      user,
      accessToken,
      refreshToken,
      workspaces,
      isNewUser,
      expiresAtMs: Date.now() + EXCHANGE_TICKET_TTL_MS,
    });

    logger.info(
      { provider: params.provider, isNewUser, correlationId: params.correlationId },
      'OAuth authentication completed'
    );

    return {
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
      createdAt: string;
    };
    accessToken: string;
    refreshToken: string;
    defaultWorkspace: WorkspaceDoc & { role: WorkspaceRole };
    workspaces: Array<WorkspaceDoc & { role: WorkspaceRole }>;
    isNewUser: boolean;
  }> {
    this.pruneExpired();
    const ticket = this.exchangeTickets.get(exchangeCode);
    this.exchangeTickets.delete(exchangeCode);

    if (!ticket || ticket.expiresAtMs <= Date.now()) {
      throw new OAuthError(401, 'InvalidOAuthExchange', 'OAuth sign-in ticket is invalid or expired.');
    }

    const activeUser = await store.findUserById(ticket.user.id);
    if (!activeUser || activeUser.deletionStatus === 'deleting' || store.isUserRevokedOrDeleting(activeUser.id)) {
      throw new OAuthError(401, 'Unauthorized', 'User account is no longer active.');
    }

    return {
      user: {
        id: activeUser.id,
        email: activeUser.email,
        name: activeUser.name,
        emailVerified: activeUser.emailVerified,
        emailVerifiedAt: activeUser.emailVerifiedAt,
        createdAt: activeUser.createdAt,
      },
      accessToken: ticket.accessToken,
      refreshToken: ticket.refreshToken,
      defaultWorkspace: ticket.workspaces[0],
      workspaces: ticket.workspaces,
      isNewUser: ticket.isNewUser,
    };
  }
}

export const oauthService = new OAuthService();
