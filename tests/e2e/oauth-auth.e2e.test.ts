import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import request from "supertest";

process.env.NODE_ENV = "test";
process.env.ZENVOKET_DISABLE_DISK_STORE = "true";
process.env.WEBHOOK_MAX_ATTEMPTS = "2";

import {
  createNestTestingApp,
  type NestTestingHandle,
} from "../../apps/api/src/app.bootstrap.ts";
import {
  clearCapturedEmailsForTesting,
  getCapturedEmailsForTesting,
} from "../../apps/api/src/infrastructure/mail/email.service.ts";

interface OAuthHtmlPayload {
  type: string;
  ok: boolean;
  provider: "google" | "github";
  exchangeCode?: string;
  error?: string;
}

function extractOAuthPayloadFromHtml(html: string): OAuthHtmlPayload {
  const match = html.match(/var payload = (\{[^\n]+\});/);
  expect(match?.[1]).toBeTruthy();
  const normalizedJson = match![1]
    .replace(/\\u003c/g, "<")
    .replace(/\\u003e/g, ">")
    .replace(/\\u0026/g, "&");
  return JSON.parse(normalizedJson) as OAuthHtmlPayload;
}

describe("Google & GitHub OAuth Authentication E2E", () => {
  let nest: NestTestingHandle;
  let app: NestTestingHandle["httpApp"];
  let oauthService: NestTestingHandle["oauthService"];

  const prevEnv = {
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET,
    TRUSTED_ORIGINS: process.env.TRUSTED_ORIGINS,
  };

  beforeAll(async () => {
    nest = await createNestTestingApp();
    app = nest.httpApp;
    oauthService = nest.oauthService;
  });

  beforeEach(() => {
    oauthService.resetForTesting();
    nest.deliveryEngine.resetForTesting();
    nest.rateLimiter.resetForTesting();
    nest.db.resetForTesting();
    clearCapturedEmailsForTesting();
    process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
    process.env.GITHUB_CLIENT_ID = "test-github-client-id";
    process.env.GITHUB_CLIENT_SECRET = "test-github-client-secret";
    process.env.TRUSTED_ORIGINS =
      "https://ais-dev-6ecruyl6jamulkwxc4rhsc-222132256418.asia-southeast1.run.app";
  });

  afterEach(() => {
    oauthService.resetForTesting();
    nest.deliveryEngine.resetForTesting();
  });

  afterAll(async () => {
    await nest.close();
    const restore = (key: keyof typeof prevEnv) => {
      if (prevEnv[key] === undefined) delete process.env[key];
      else process.env[key] = prevEnv[key];
    };
    restore("GOOGLE_CLIENT_ID");
    restore("GOOGLE_CLIENT_SECRET");
    restore("GITHUB_CLIENT_ID");
    restore("GITHUB_CLIENT_SECRET");
    restore("TRUSTED_ORIGINS");
  });

  it("reports provider configuration state and returns 503 when OAuth credentials are unset", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GITHUB_CLIENT_ID;
    delete process.env.GITHUB_CLIENT_SECRET;

    const availRes = await request(app)
      .get("/api/v1/auth/oauth/providers")
      .expect(200);
    expect(availRes.body.providers).toEqual({
      google: {
        configured: false,
        callbackPath: "/api/v1/auth/oauth/google/callback",
      },
      github: {
        configured: false,
        callbackPath: "/api/v1/auth/oauth/github/callback",
      },
    });

    const gUrlRes = await request(app)
      .get("/api/v1/auth/oauth/google/url")
      .expect(503);
    expect(gUrlRes.body.error).toBe("OAuthNotConfigured");

    const ghUrlRes = await request(app)
      .get("/api/v1/auth/oauth/github/url")
      .expect(503);
    expect(ghUrlRes.body.error).toBe("OAuthNotConfigured");

    const badProvider = await request(app)
      .get("/api/v1/auth/oauth/gitlab/url")
      .expect(400);
    expect(badProvider.body.error).toBe("ValidationError");
  });

  it("creates a new verified user, default Owner workspace, and session on Google signup, then logs in on repeat", async () => {
    let observedPkceVerifier: string | undefined;
    oauthService.setAdapterForTesting({
      async exchangeCodeForProfile({ provider, code, codeVerifier }) {
        expect(provider).toBe("google");
        expect(code).toBe("google_auth_code_1");
        observedPkceVerifier = codeVerifier;
        return {
          provider: "google",
          providerUserId: "google-sub-1001",
          email: "google.dev@zenvoket.dev",
          name: "Ada Lovelace",
          emailVerified: true,
        };
      },
    });

    const availRes = await request(app)
      .get("/api/v1/auth/oauth/providers")
      .expect(200);
    expect(availRes.body.providers.google.configured).toBe(true);

    const trustedRunAppOrigin =
      "https://ais-dev-6ecruyl6jamulkwxc4rhsc-222132256418.asia-southeast1.run.app";
    const urlRes = await request(app)
      .get("/api/v1/auth/oauth/google/url")
      .query({ origin: trustedRunAppOrigin })
      .expect(200);

    // Untrusted wildcard subdomain origin must be rejected
    const untrustedRes = await request(app)
      .get("/api/v1/auth/oauth/google/url")
      .query({ origin: "https://untrusted-app.run.app" })
      .expect(400);
    expect(untrustedRes.body.error).toBe("UntrustedOrigin");

    const authUrl = new URL(urlRes.body.url as string);
    expect(authUrl.origin).toBe("https://accounts.google.com");
    expect(authUrl.searchParams.get("client_id")).toBe("test-google-client-id");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("code_challenge")).toBeTruthy();
    const state = authUrl.searchParams.get("state")!;
    expect(state).toBeTruthy();

    const cbRes = await request(app)
      .get("/api/v1/auth/oauth/google/callback")
      .query({ code: "google_auth_code_1", state })
      .expect(200);

    expect(observedPkceVerifier).toBeTruthy();
    expect(cbRes.headers["content-type"]).toContain("text/html");
    expect(cbRes.text).toContain(
      `var targetOrigin = ${JSON.stringify(trustedRunAppOrigin)};`,
    );
    expect(cbRes.text).toContain(
      "window.opener.postMessage(payload, targetOrigin);",
    );
    expect(cbRes.text).not.toContain("postMessage(payload, '*')");
    const rawSetCookie = cbRes.headers["set-cookie"] as
      | string
      | string[]
      | undefined;
    const setCookies = Array.isArray(rawSetCookie)
      ? rawSetCookie
      : rawSetCookie
        ? [rawSetCookie]
        : [];
    expect(setCookies.some((c) => c.startsWith("hr_refresh_token="))).toBe(
      true,
    );

    const htmlPayload = extractOAuthPayloadFromHtml(cbRes.text);
    expect(htmlPayload.type).toBe("Zenvoket_OAUTH_RESULT");
    expect(htmlPayload.ok).toBe(true);
    expect(htmlPayload.provider).toBe("google");
    expect(htmlPayload.exchangeCode).toBeTruthy();

    const exchangeRes = await request(app)
      .post("/api/v1/auth/oauth/exchange")
      .send({ exchangeCode: htmlPayload.exchangeCode })
      .expect(200);

    expect(exchangeRes.body.isNewUser).toBe(true);
    expect(exchangeRes.body.user.email).toBe("google.dev@zenvoket.dev");
    expect(exchangeRes.body.user.name).toBe("Ada Lovelace");
    expect(exchangeRes.body.user.emailVerified).toBe(true);
    expect(exchangeRes.body.accessToken).toBeTruthy();
    expect(exchangeRes.body.refreshToken).toBeTruthy();
    expect(exchangeRes.body.defaultWorkspace).toMatchObject({
      name: "Ada Lovelace's Workspace",
      role: "Owner",
    });
    expect(exchangeRes.body.workspaces).toHaveLength(1);

    // Exchange code is strictly single-use
    await request(app)
      .post("/api/v1/auth/oauth/exchange")
      .send({ exchangeCode: htmlPayload.exchangeCode })
      .expect(401);

    // Authenticated endpoints work with the issued access token
    const meRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${exchangeRes.body.accessToken}`)
      .expect(200);
    expect(meRes.body.user.id).toBe(exchangeRes.body.user.id);

    const wsRes = await request(app)
      .get("/api/v1/workspaces")
      .set("Authorization", `Bearer ${exchangeRes.body.accessToken}`)
      .expect(200);
    expect(wsRes.body.items).toHaveLength(1);
    expect(wsRes.body.items[0].id).toBe(exchangeRes.body.defaultWorkspace.id);

    // OAuth-only user cannot authenticate with arbitrary password or change-password without setting one
    await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "google.dev@zenvoket.dev", password: "Password123!" })
      .expect(401);
    await request(app)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${exchangeRes.body.accessToken}`)
      .send({ currentPassword: "anything", newPassword: "Password123!" })
      .expect(400);

    // Repeat Google sign-in logs into existing user without creating a duplicate workspace
    const urlRes2 = await request(app)
      .get("/api/v1/auth/oauth/google/url")
      .expect(200);
    const state2 = new URL(urlRes2.body.url as string).searchParams.get(
      "state",
    )!;
    const cbRes2 = await request(app)
      .get("/api/v1/auth/oauth/google/callback")
      .query({ code: "google_auth_code_1", state: state2 })
      .expect(200);
    const payload2 = extractOAuthPayloadFromHtml(cbRes2.text);

    const loginRes = await request(app)
      .post("/api/v1/auth/oauth/exchange")
      .send({ exchangeCode: payload2.exchangeCode })
      .expect(200);

    expect(loginRes.body.isNewUser).toBe(false);
    expect(loginRes.body.user.id).toBe(exchangeRes.body.user.id);
    expect(loginRes.body.workspaces).toHaveLength(1);
    expect(loginRes.body.defaultWorkspace.id).toBe(
      exchangeRes.body.defaultWorkspace.id,
    );
  });

  it("creates a new verified user and default workspace on GitHub signup (including trailing-slash callback)", async () => {
    oauthService.setAdapterForTesting({
      async exchangeCodeForProfile({ provider, code }) {
        expect(provider).toBe("github");
        expect(code).toBe("gh_code_42");
        return {
          provider: "github",
          providerUserId: "987654",
          email: "octocat@zenvoket.dev",
          name: "Mona Octocat",
          emailVerified: true,
        };
      },
    });

    const urlRes = await request(app)
      .get("/api/v1/auth/oauth/github/url")
      .expect(200);
    const authUrl = new URL(urlRes.body.url as string);
    expect(authUrl.origin).toBe("https://github.com");
    expect(authUrl.searchParams.get("scope")).toBe("read:user user:email");
    const state = authUrl.searchParams.get("state")!;

    const cbRes = await request(app)
      .get("/api/v1/auth/oauth/github/callback/")
      .query({ code: "gh_code_42", state })
      .expect(200);

    const htmlPayload = extractOAuthPayloadFromHtml(cbRes.text);
    expect(htmlPayload.ok).toBe(true);
    expect(htmlPayload.provider).toBe("github");

    const exchangeRes = await request(app)
      .post("/api/v1/auth/oauth/exchange")
      .send({ exchangeCode: htmlPayload.exchangeCode })
      .expect(200);

    expect(exchangeRes.body.isNewUser).toBe(true);
    expect(exchangeRes.body.user.email).toBe("octocat@zenvoket.dev");
    expect(exchangeRes.body.user.emailVerified).toBe(true);
    expect(exchangeRes.body.defaultWorkspace).toMatchObject({
      name: "Mona Octocat's Workspace",
      role: "Owner",
    });
  });

  it("links OAuth login to an existing OTP-verified email/password account and preserves password login", async () => {
    await request(app)
      .post("/api/v1/auth/register")
      .send({
        name: "Grace Hopper",
        email: "grace@zenvoket.dev",
        password: "Password123!",
      })
      .expect(202);
    const emails = getCapturedEmailsForTesting("grace@zenvoket.dev");
    const otpMatch = emails[0].text.match(/\b(\d{6})\b/);
    expect(otpMatch?.[1]).toMatch(/^\d{6}$/);

    const verifyRes = await request(app)
      .post("/api/v1/auth/verify-otp")
      .send({ email: "grace@zenvoket.dev", otp: otpMatch![1] })
      .expect(201);

    oauthService.setAdapterForTesting({
      async exchangeCodeForProfile() {
        return {
          provider: "github",
          providerUserId: "gh-grace-1",
          email: "grace@zenvoket.dev",
          name: "Grace Hopper",
          emailVerified: true,
        };
      },
    });

    const urlRes = await request(app)
      .get("/api/v1/auth/oauth/github/url")
      .expect(200);
    const state = new URL(urlRes.body.url as string).searchParams.get("state")!;
    const cbRes = await request(app)
      .get("/api/v1/auth/oauth/github/callback")
      .query({ code: "gh_grace", state })
      .expect(200);
    const payload = extractOAuthPayloadFromHtml(cbRes.text);

    const exchangeRes = await request(app)
      .post("/api/v1/auth/oauth/exchange")
      .send({ exchangeCode: payload.exchangeCode })
      .expect(200);

    expect(exchangeRes.body.isNewUser).toBe(false);
    expect(exchangeRes.body.user.id).toBe(verifyRes.body.user.id);
    expect(exchangeRes.body.defaultWorkspace.id).toBe(
      verifyRes.body.defaultWorkspace.id,
    );

    // Existing email/password login still works
    await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "grace@zenvoket.dev", password: "Password123!" })
      .expect(200);
  });

  it("rejects state mismatch, replay, cross-provider state, unverified emails, and escapes provider XSS errors", async () => {
    const urlRes = await request(app)
      .get("/api/v1/auth/oauth/google/url")
      .expect(200);
    const validState = new URL(urlRes.body.url as string).searchParams.get(
      "state",
    )!;

    // Wrong provider for state
    const wrongProviderRes = await request(app)
      .get("/api/v1/auth/oauth/github/callback")
      .query({ code: "abc", state: validState })
      .expect(400);
    expect(extractOAuthPayloadFromHtml(wrongProviderRes.text).ok).toBe(false);

    // Replaying consumed state fails
    const replayRes = await request(app)
      .get("/api/v1/auth/oauth/google/callback")
      .query({ code: "abc", state: validState })
      .expect(400);
    expect(extractOAuthPayloadFromHtml(replayRes.text).ok).toBe(false);

    // XSS in provider error_description is escaped
    const deniedRes = await request(app)
      .get("/api/v1/auth/oauth/github/callback")
      .query({
        error: "temporarily_unavailable",
        error_description: '<script>alert("xss")</script>',
      })
      .expect(400);
    expect(deniedRes.text).not.toContain('<script>alert("xss")</script>');
    expect(deniedRes.text).toContain(
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;",
    );
    const deniedPayload = extractOAuthPayloadFromHtml(deniedRes.text);
    expect(deniedPayload.ok).toBe(false);

    // Unverified provider email rejected
    oauthService.setAdapterForTesting({
      async exchangeCodeForProfile() {
        return {
          provider: "google",
          providerUserId: "sub-unverified",
          email: "unverified@zenvoket.dev",
          name: "Unverified User",
          emailVerified: false,
        };
      },
    });
    const urlRes2 = await request(app)
      .get("/api/v1/auth/oauth/google/url")
      .expect(200);
    const state2 = new URL(urlRes2.body.url as string).searchParams.get(
      "state",
    )!;
    const unverifiedRes = await request(app)
      .get("/api/v1/auth/oauth/google/callback")
      .query({ code: "code_unv", state: state2 })
      .expect(400);
    const unverifiedPayload = extractOAuthPayloadFromHtml(unverifiedRes.text);
    expect(unverifiedPayload.ok).toBe(false);
    expect(unverifiedPayload.error).toContain("verified");
  });
});
