import crypto from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { OAuthError } from '../../common/errors.js';
import { escapeHtml, getClientIp, setRefreshCookie } from '../../common/http-helpers.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { OAuthProvider, OAuthStatePurpose, RequestWithContext } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { RateLimiterService } from '../../infrastructure/rate-limit/rate-limiter.service.js';
import { oauthExchangeSchema, type OAuthExchangeDto } from './dto/oauth.dto.js';
import { OAuthService } from './oauth.service.js';

const OAUTH_NONCE_COOKIE = 'hr_oauth_nonce';

function parseOAuthProvider(raw: unknown): OAuthProvider | null {
  if (raw === 'google' || raw === 'github') return raw;
  return null;
}

function renderOAuthCallbackHtml(payload: {
  ok: boolean;
  provider: OAuthProvider;
  purpose: OAuthStatePurpose;
  targetOrigin: string;
  exchangeCode?: string;
  error?: string;
}): string {
  const providerLabel = payload.provider === 'google' ? 'Google' : 'GitHub';
  const serialized = JSON.stringify({
    type: 'Zenvoket_OAUTH_RESULT',
    ok: payload.ok,
    provider: payload.provider,
    purpose: payload.purpose,
    exchangeCode: payload.exchangeCode,
    error: payload.error,
  })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

  const safeTargetOriginJson = JSON.stringify(payload.targetOrigin)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

  const queryParams =
    payload.ok && payload.exchangeCode
      ? payload.purpose === 'delete_reauth'
        ? `oauth_reauth_code=${encodeURIComponent(payload.exchangeCode)}&oauth_provider=${encodeURIComponent(payload.provider)}`
        : `oauth_code=${encodeURIComponent(payload.exchangeCode)}&oauth_provider=${encodeURIComponent(payload.provider)}`
      : `oauth_error=${encodeURIComponent(payload.error || 'Authentication failed')}`;

  const fallbackHref = `${payload.targetOrigin}/?${queryParams}`;

  const heading = payload.ok
    ? `${providerLabel} authentication complete`
    : `${providerLabel} authentication failed`;
  const detail = payload.ok
    ? 'Returning you to Zenvoket. You can close this window if it does not close automatically.'
    : escapeHtml(payload.error || 'Unable to complete OAuth sign-in.');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(heading)} — Zenvoket</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #09090b; color: #fafafa; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; padding: 24px; }
    .card { max-width: 400px; width: 100%; border: 1px solid #27272a; background: #101014; border-radius: 12px; padding: 24px; text-align: center; }
    h1 { font-size: 16px; margin: 0 0 8px; font-weight: 600; }
    p { font-size: 13px; line-height: 1.5; color: #a1a1aa; margin: 0 0 18px; }
    a, button { display: inline-block; padding: 8px 14px; border-radius: 8px; border: 1px solid #27272a; background: #8b5cf6; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 500; cursor: pointer; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(heading)}</h1>
    <p>${detail}</p>
    <a id="fallback-link" href="${escapeHtml(fallbackHref)}">Return to Zenvoket</a>
  </main>
  <script>
    (function () {
      var payload = ${serialized};
      var targetOrigin = ${safeTargetOriginJson};
      var delivered = false;
      try {
        if (window.opener && !window.opener.closed && targetOrigin && targetOrigin !== '*') {
          window.opener.postMessage(payload, targetOrigin);
          delivered = true;
          window.close();
        }
      } catch (e) {
        delivered = false;
      }
      if (!delivered) {
        var link = document.getElementById('fallback-link');
        if (link && link.getAttribute('href')) {
          window.location.replace(link.getAttribute('href'));
        }
      }
    })();
  </script>
</body>
</html>`;
}

@Controller('auth/oauth')
export class OAuthController {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(OAuthService) private readonly oauthService: OAuthService,
    @Inject(RateLimiterService) private readonly rateLimiter: RateLimiterService
  ) {}

  @Get('providers')
  getProviders() {
    return { providers: this.oauthService.getProviderAvailability() };
  }

  @Get(':provider/url')
  async getAuthorizationUrl(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Param('provider') rawProvider: string,
    @Query('origin') queryOrigin?: string
  ) {
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:oauth-url:${getClientIp(req)}`,
        30,
        60_000
      ))
    ) {
      return;
    }
    const provider = parseOAuthProvider(rawProvider);
    if (!provider) {
      res.status(400);
      return { error: 'ValidationError', message: 'Unsupported OAuth provider' };
    }
    const clientOrigin =
      (typeof queryOrigin === 'string' && queryOrigin.trim()) ||
      req.get('origin') ||
      undefined;
    const stateNonce = crypto.randomBytes(16).toString('base64url');
    const result = await this.oauthService.createAuthorizationUrl({
      provider,
      clientOrigin,
      purpose: 'login',
      stateNonce,
    });

    res.cookie(OAUTH_NONCE_COOKIE, stateNonce, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/api/v1/auth/oauth',
      maxAge: 10 * 60_000,
    });

    return {
      url: result.url,
      provider: result.provider,
      redirectUri: result.redirectUri,
    };
  }

  @Get([':provider/callback', ':provider/callback/'])
  async handleCallback(
    @Req() req: RequestWithContext,
    @Res() res: Response,
    @Param('provider') rawProvider: string,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') providerError?: string,
    @Query('error_description') providerErrorDescription?: string
  ): Promise<void> {
    const provider = parseOAuthProvider(rawProvider);
    if (!provider) {
      res.status(400).json({ error: 'ValidationError', message: 'Unsupported OAuth provider' });
      return;
    }

    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:oauth-cb:${getClientIp(req)}`,
        30,
        60_000
      ))
    ) {
      return;
    }

    const stateNonceCookie =
      typeof req.cookies?.[OAUTH_NONCE_COOKIE] === 'string'
        ? req.cookies[OAUTH_NONCE_COOKIE]
        : undefined;

    res.clearCookie(OAUTH_NONCE_COOKIE, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/api/v1/auth/oauth',
    });

    try {
      const result = await this.oauthService.completeCallback({
        provider,
        code: typeof code === 'string' ? code : undefined,
        state: typeof state === 'string' ? state : undefined,
        providerError: typeof providerError === 'string' ? providerError : undefined,
        providerErrorDescription:
          typeof providerErrorDescription === 'string' ? providerErrorDescription : undefined,
        stateNonceCookie,
        userAgent: req.get('user-agent') || 'unknown',
        ipAddress: getClientIp(req),
        correlationId: req.correlationId || '',
      });

      if (result.purpose === 'login' && result.refreshToken) {
        setRefreshCookie(res, result.refreshToken, this.config.refreshTokenTtlSeconds);
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).type('text/html').send(
        renderOAuthCallbackHtml({
          ok: true,
          provider,
          purpose: result.purpose,
          targetOrigin: result.targetOrigin,
          exchangeCode: result.exchangeCode,
        })
      );
    } catch (err) {
      const status = err instanceof OAuthError ? err.statusCode : 500;
      const safeMessage =
        err instanceof OAuthError
          ? err.message
          : 'Authentication could not be completed. Please try again.';
      const targetOrigin =
        err instanceof OAuthError && err.targetOrigin
          ? err.targetOrigin
          : this.oauthService.getFallbackTargetOrigin();

      this.config.logger.warn(
        {
          provider,
          statusCode: status,
          error: err instanceof Error ? err.message : 'OAuth error',
          correlationId: req.correlationId,
        },
        'OAuth callback failed'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(status).type('text/html').send(
        renderOAuthCallbackHtml({
          ok: false,
          provider,
          purpose: 'login',
          targetOrigin,
          error: safeMessage,
        })
      );
    }
  }

  @Post('exchange')
  @HttpCode(200)
  async exchangeCode(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Body() rawBody: unknown
  ) {
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:oauth-exch:${getClientIp(req)}`,
        30,
        60_000
      ))
    ) {
      return;
    }

    const dto: OAuthExchangeDto = new ZodValidationPipe(
      oauthExchangeSchema,
      () => 'Valid OAuth exchange code is required'
    ).transform(rawBody);

    const result = await this.oauthService.consumeExchangeCode(dto.exchangeCode);
    setRefreshCookie(res, result.refreshToken, this.config.refreshTokenTtlSeconds);

    return {
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      defaultWorkspace: result.defaultWorkspace,
      workspaces: result.workspaces,
      isNewUser: result.isNewUser,
    };
  }
}
