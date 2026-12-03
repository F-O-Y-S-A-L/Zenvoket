import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
  Webhook,
} from 'lucide-react';
import { apiRequest, apiUrl, getApiBaseUrl, setAuthTokens } from '../api';
import { Button, Card, CopyButton, FieldLabel, inputBaseClass } from '../components/UiPrimitives';
import type { RouteId, User, Workspace } from '../types';

const CURL_SNIPPET = `curl -X POST https://api.zenvoket.dev/api/v1/events \\
  -H "Authorization: Bearer hr_live_..." \\
  -H "Idempotency-Key: ord_123_created" \\
  -H "Content-Type: application/json" \\
  -d '{
    "type": "order.created",
    "data": {
      "orderId": "ord_123",
      "amount": 1500,
      "currency": "BDT"
    }
  }'`;

const SDK_SNIPPET = `import { constructEvent } from '@zenvoket/sdk-node';

app.post('/webhooks', express.raw({ type: 'application/json' }), (req, res) => {
  const event = constructEvent({
    rawBody: req.body.toString('utf8'),
    headers: req.headers,
    secrets: [process.env.zenvoket_SIGNING_SECRET!],
    toleranceSeconds: 300,
  });

  // Deduplicate by event.id in your receiver database
  res.status(200).json({ received: event.id });
});`;

export function LandingPage({
  darkMode,
  onToggleTheme,
  onNavigate,
  isAuthenticated,
}: {
  darkMode: boolean;
  onToggleTheme: () => void;
  onNavigate: (route: RouteId) => void;
  isAuthenticated: boolean;
}) {
  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] text-[#09090B] dark:text-[#FAFAFA]">
      {/* Strict 3-Zone Top Bar */}
      <header className="border-b border-[#E4E4E7] dark:border-[#27272A] bg-white/85 dark:bg-[#09090B]/90 backdrop-blur-sm sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => onNavigate('landing')}
            className="text-base font-bold tracking-tight text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap shrink-0 font-display cursor-pointer"
          >
            zenvoket
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#52525B] dark:text-[#A1A1AA]">
            <a
              href="#architecture"
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0"
            >
              Architecture
            </a>
            <a
              href="#security"
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0"
            >
              Security
            </a>
            <a
              href="#sdk"
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0"
            >
              Verification SDK
            </a>
            <button
              type="button"
              onClick={() => onNavigate('login')}
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => onNavigate(isAuthenticated ? 'dashboard' : 'register')}
            >
              {isAuthenticated ? 'Open Console' : 'Get Started'}
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="max-w-7xl mx-auto px-6 pt-16 pb-20 lg:pt-20 lg:pb-24 grid lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7">
            <p className="text-xs font-medium text-[#8B5CF6] tracking-wide">
              Transactional Outbox · HMAC-SHA256 Signing · SSRF-Hardened Delivery
            </p>
            <h1 className="mt-4 text-4xl sm:text-5xl font-bold tracking-tight text-[#09090B] dark:text-[#FAFAFA] leading-[1.08] text-balance">
              Webhook infrastructure engineered for zero silent drops.
            </h1>
            <p className="mt-5 text-base text-[#52525B] dark:text-[#A1A1AA] max-w-2xl leading-relaxed">
              zenvoket separates event ingestion from outbound HTTP delivery using atomic MongoDB outbox transactions, BullMQ exponential backoff, immutable attempt logs, Dead Letter Queue replay, and DNS-pinned SSRF protection.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="primary"
                onClick={() => onNavigate(isAuthenticated ? 'dashboard' : 'register')}
              >
                {isAuthenticated ? 'Go to Dashboard' : 'Create Workspace'}
                <ArrowRight className="w-4 h-4" />
              </Button>
              <a
                href={apiUrl('/system/export-zip')}
                className="inline-flex items-center gap-1.5 h-9 px-4 text-xs sm:text-sm font-medium rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] text-[#09090B] dark:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                Download Monorepo ZIP
              </a>
              <Button
                type="button"
                variant="ghost"
                onClick={onToggleTheme}
                aria-label="Toggle color theme"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                {darkMode ? 'Light' : 'Dark'}
              </Button>
            </div>
          </div>

          <div className="lg:col-span-5">
            <Card className="overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5] dark:bg-[#101014] flex items-center justify-between gap-3">
                <span className="text-xs font-mono font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                  POST /api/v1/events
                </span>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono text-[#10B981]">201 Created</span>
                  <CopyButton value={CURL_SNIPPET} label="Copy" />
                </div>
              </div>
              <pre className="p-4 text-xs font-mono text-[#52525B] dark:text-[#D4D4D8] bg-[#FAFAFA] dark:bg-[#09090B] overflow-x-auto leading-relaxed">
                {CURL_SNIPPET}
              </pre>
              <div className="px-4 py-2.5 border-t border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between text-xs text-[#71717A] font-mono">
                <span>Atomic Outbox Commit</span>
                <span>At-Least-Once Delivery</span>
              </div>
            </Card>
          </div>
        </section>

        {/* Architecture Pillars */}
        <section id="architecture" className="border-t border-[#E4E4E7] dark:border-[#27272A] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-6">
            <h2 className="text-2xl font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA]">
              End-to-end delivery guarantees
            </h2>
            <p className="mt-2 text-sm text-[#52525B] dark:text-[#A1A1AA] max-w-2xl">
              Every stage of the pipeline is built around durable state transitions, strict workspace isolation, and immutable operational history.
            </p>
            <div className="mt-10 grid md:grid-cols-3 gap-6">
              <Card className="p-6 hover:border-[#8B5CF6]/40 transition-colors duration-150">
                <Webhook className="w-5 h-5 text-[#8B5CF6]" />
                <h3 className="mt-4 text-base font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                  Transactional Outbox & BullMQ
                </h3>
                <p className="mt-2 text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                  Events, deliveries, and outbox records commit together inside one atomic transaction. A standalone dispatcher claims unpublished records, recovers stale locks, and reconciles orphaned jobs.
                </p>
              </Card>
              <Card className="p-6 hover:border-[#8B5CF6]/40 transition-colors duration-150">
                <ShieldCheck className="w-5 h-5 text-[#10B981]" />
                <h3 className="mt-4 text-base font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                  DNS-Pinned SSRF Defense
                </h3>
                <p className="mt-2 text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                  Blocks private IPv4/IPv6 ranges, loopback, cloud metadata endpoints, embedded credentials, redirects, and restricted ports while pinning resolved IPs with TLS SNI validation.
                </p>
              </Card>
              <Card className="p-6 hover:border-[#8B5CF6]/40 transition-colors duration-150">
                <KeyRound className="w-5 h-5 text-[#F59E0B]" />
                <h3 className="mt-4 text-base font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                  Multi-Tenant RBAC & Secrets
                </h3>
                <p className="mt-2 text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                  Peppered API key digests, AES-256-GCM envelope-encrypted signing secrets with key versioning, rotating refresh token families with reuse detection, and immutable audit trails.
                </p>
              </Card>
            </div>
          </div>
        </section>

        {/* Security & SDK */}
        <section id="security" className="border-t border-[#E4E4E7] dark:border-[#27272A] py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-6 grid lg:grid-cols-2 gap-10 items-start">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA]">
                Verifiable webhook signatures
              </h2>
              <p className="mt-2 text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                Every outbound request includes canonical HMAC-SHA256 signatures over timestamp, event ID, event type, and raw payload, supporting zero-downtime secret rotation and replay window validation.
              </p>
              <ul className="mt-6 space-y-3 text-sm text-[#52525B] dark:text-[#D4D4D8]">
                <li className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                  <span>Constant-time signature verification via @zenvoket/sdk-node</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                  <span>Per-endpoint concurrency, rate limits, and automatic circuit breakers</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                  <span>Immutable DeliveryAttempt logs with header redaction and bounded previews</span>
                </li>
              </ul>
            </div>

            <div id="sdk">
              <Card className="overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5] dark:bg-[#101014] flex items-center justify-between">
                  <span className="text-xs font-mono font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                    @zenvoket/sdk-node
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-mono text-[#71717A]">TypeScript</span>
                    <CopyButton value={SDK_SNIPPET} label="Copy" />
                  </div>
                </div>
                <pre className="p-4 text-xs font-mono text-[#52525B] dark:text-[#D4D4D8] bg-[#FAFAFA] dark:bg-[#09090B] overflow-x-auto leading-relaxed">
                  {SDK_SNIPPET}
                </pre>
              </Card>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E4E4E7] dark:border-[#27272A] py-8">
        <div className="max-w-7xl mx-auto px-6 flex flex-wrap items-center justify-between gap-4 text-xs text-[#71717A]">
          <span>zenvoket Webhook Infrastructure Platform</span>
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => onNavigate('login')}
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onNavigate('register')}
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
            >
              Register
            </button>
            <a
              href={apiUrl('/system/export-zip')}
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors"
            >
              Export ZIP
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export interface PendingVerificationState {
  email: string;
  expiresAt: string;
  resendAvailableAt: string;
}

function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function AuthPages({
  mode,
  pendingVerification,
  initialResetToken,
  onClearResetToken,
  onPendingVerification,
  onNavigate,
  onAuthSuccess,
  onNotify,
}: {
  mode: 'register' | 'verify-otp' | 'login' | 'verify-email' | 'forgot-password' | 'reset-password';
  pendingVerification?: PendingVerificationState | null;
  initialResetToken?: string;
  onClearResetToken?: () => void;
  onPendingVerification?: (pending: PendingVerificationState) => void;
  onNavigate: (route: RouteId) => void;
  onAuthSuccess: (user: User, workspaces?: Workspace[]) => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState(pendingVerification?.email || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [token, setToken] = useState('');
  const [resetToken, setResetToken] = useState(initialResetToken || '');
  const [forgotSuccessMessage, setForgotSuccessMessage] = useState<string | null>(null);
  const [resetSuccessMessage, setResetSuccessMessage] = useState<string | null>(null);
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [resendBusy, setResendBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pendingCredentials, setPendingCredentials] = useState<{
    name: string;
    email: string;
    password: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState<'google' | 'github' | null>(null);
  const otpInputRefs = React.useRef<Array<HTMLInputElement | null>>([]);
  const verifyInFlightRef = React.useRef(false);
  const lastAttemptedOtpRef = React.useRef<string | null>(null);
  const oauthPopupWatcherRef = React.useRef<number | null>(null);
  const oauthCompletedRef = React.useRef(false);

  const stopOAuthWatcher = React.useCallback(() => {
    if (oauthPopupWatcherRef.current !== null) {
      window.clearInterval(oauthPopupWatcherRef.current);
      oauthPopupWatcherRef.current = null;
    }
  }, []);

  const completeOAuthExchange = React.useCallback(
    async (exchangeCode: string) => {
      oauthCompletedRef.current = true;
      stopOAuthWatcher();
      setError(null);
      setBusy(true);
      try {
        const res = await apiRequest<{
          user: User;
          accessToken: string;
          refreshToken: string;
          defaultWorkspace: Workspace;
          workspaces?: Workspace[];
          isNewUser: boolean;
        }>('/auth/oauth/exchange', {
          method: 'POST',
          body: { exchangeCode },
          skipRefresh: true,
        });
        setAuthTokens(res.accessToken, res.refreshToken);
        onNotify(
          'success',
          res.isNewUser ? 'Workspace created' : 'Signed in',
          res.isNewUser ? `Welcome to zenvoket, ${res.user.name}` : `Welcome back, ${res.user.name}`
        );
        onAuthSuccess(res.user, res.workspaces || [{ ...res.defaultWorkspace, role: 'Owner' }]);
      } catch (err) {
        const apiErr = err as { message?: string };
        setError(apiErr.message || 'Unable to complete OAuth authentication.');
      } finally {
        setBusy(false);
        setOauthBusy(null);
      }
    },
    [onAuthSuccess, onNotify, stopOAuthWatcher]
  );

  React.useEffect(() => {
    const isAllowedOrigin = (origin: string) => {
      if (origin === window.location.origin) return true;
      try {
        const apiBase = getApiBaseUrl();
        if (apiBase.startsWith('http://') || apiBase.startsWith('https://')) {
          if (new URL(apiBase).origin === origin) return true;
        }
        const parsed = new URL(origin);
        if (
          parsed.protocol === 'https:' &&
          (parsed.hostname.endsWith('.run.app') || parsed.hostname.endsWith('.vercel.app'))
        ) {
          return true;
        }
        if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
          return true;
        }
      } catch {
        return false;
      }
      return false;
    };

    const onMessage = (
      event: MessageEvent<{
        type?: string;
        ok?: boolean;
        provider?: 'google' | 'github';
        exchangeCode?: string;
        error?: string;
      }>
    ) => {
      if (!isAllowedOrigin(event.origin)) return;
      const data = event.data;
      if (!data || data.type !== 'zenvoket_OAUTH_RESULT') return;

      oauthCompletedRef.current = true;
      stopOAuthWatcher();

      if (!data.ok || !data.exchangeCode) {
        setOauthBusy(null);
        setError(data.error || 'OAuth authentication failed.');
        return;
      }

      void completeOAuthExchange(data.exchangeCode);
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopOAuthWatcher();
    };
  }, [completeOAuthExchange, stopOAuthWatcher]);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthError = params.get('oauth_error');
    const oauthCode = params.get('oauth_code');
    if (!oauthError && !oauthCode) return;

    window.history.replaceState({}, '', window.location.pathname);
    if (oauthError) {
      setError(oauthError);
    } else if (oauthCode) {
      const providerParam = params.get('oauth_provider');
      setOauthBusy(providerParam === 'github' ? 'github' : 'google');
      void completeOAuthExchange(oauthCode);
    }
  }, [completeOAuthExchange]);

  const startOAuth = async (provider: 'google' | 'github') => {
    setError(null);
    oauthCompletedRef.current = false;
    setOauthBusy(provider);
    stopOAuthWatcher();

    const popup = window.open(
      'about:blank',
      'zenvoket_oauth',
      'width=520,height=640,scrollbars=yes,resizable=yes'
    );
    if (!popup) {
      setOauthBusy(null);
      setError('Popup was blocked by your browser. Allow popups for this site and try again.');
      return;
    }

    try {
      const res = await apiRequest<{ url: string; provider: 'google' | 'github'; redirectUri: string }>(
        `/auth/oauth/${provider}/url?origin=${encodeURIComponent(window.location.origin)}`,
        { skipRefresh: true }
      );
      popup.location.href = res.url;
      oauthPopupWatcherRef.current = window.setInterval(() => {
        try {
          if (popup.closed) {
            stopOAuthWatcher();
            if (!oauthCompletedRef.current) {
              setOauthBusy(null);
            }
          }
        } catch {
          stopOAuthWatcher();
        }
      }, 400);
    } catch (err) {
      try {
        popup.close();
      } catch {
        // ignore close failure
      }
      setOauthBusy(null);
      const apiErr = err as { message?: string };
      setError(apiErr.message || `Unable to start ${provider === 'google' ? 'Google' : 'GitHub'} sign-in.`);
    }
  };

  React.useEffect(() => {
    if (pendingVerification?.email) {
      setEmail(pendingVerification.email);
    }
  }, [pendingVerification?.email]);

  React.useEffect(() => {
    if (initialResetToken) {
      setResetToken(initialResetToken);
    }
  }, [initialResetToken]);

  React.useEffect(() => {
    setError(null);
    setForgotSuccessMessage(null);
    setResetSuccessMessage(null);
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    verifyInFlightRef.current = false;
    lastAttemptedOtpRef.current = null;
    if (mode === 'reset-password') {
      setPassword('');
    }
    if (mode === 'verify-otp') {
      setOtpDigits(['', '', '', '', '', '']);
      setNowMs(Date.now());
      setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 30);
    }
  }, [mode]);

  React.useEffect(() => {
    if (!resetSuccessMessage) return;
    const timer = window.setTimeout(() => {
      onNavigate('login');
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [resetSuccessMessage, onNavigate]);

  React.useEffect(() => {
    if (mode !== 'verify-otp') return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [mode]);

  const targetOtpEmail = (pendingVerification?.email || email).trim().toLowerCase();
  const expiresRemainingSeconds = pendingVerification?.expiresAt
    ? Math.max(0, Math.ceil((Date.parse(pendingVerification.expiresAt) - nowMs) / 1000))
    : null;
  const resendCooldownSeconds = pendingVerification?.resendAvailableAt
    ? Math.max(0, Math.ceil((Date.parse(pendingVerification.resendAvailableAt) - nowMs) / 1000))
    : 0;
  const isOtpExpired = expiresRemainingSeconds !== null && expiresRemainingSeconds <= 0;
  const combinedOtp = otpDigits.join('');

  const verifyOtpCode = React.useCallback(
    async (verifyEmail: string, otpCode: string) => {
      if (verifyInFlightRef.current) return;
      verifyInFlightRef.current = true;
      lastAttemptedOtpRef.current = otpCode;
      setError(null);
      setBusy(true);
      try {
        const res = await apiRequest<{
          user: User;
          accessToken: string;
          refreshToken: string;
          defaultWorkspace: Workspace;
          workspaces?: Workspace[];
        }>('/auth/verify-otp', {
          method: 'POST',
          body: { email: verifyEmail, otp: otpCode },
          skipRefresh: true,
        });
        setAuthTokens(res.accessToken, res.refreshToken);
        onNotify('success', 'Email verified', `Workspace ready for ${res.user.email}`);
        onAuthSuccess(res.user, res.workspaces || [{ ...res.defaultWorkspace, role: 'Owner' }]);
      } catch (err) {
        const apiErr = err as { message?: string };
        setError(apiErr.message || 'Verification failed. Please check the code and try again.');
        setTimeout(() => {
          otpInputRefs.current[5]?.focus();
        }, 20);
      } finally {
        verifyInFlightRef.current = false;
        setBusy(false);
      }
    },
    [onAuthSuccess, onNotify]
  );

  React.useEffect(() => {
    if (mode !== 'verify-otp') return;
    if (combinedOtp.length < 6) {
      lastAttemptedOtpRef.current = null;
      return;
    }
    if (!/^\d{6}$/.test(combinedOtp)) return;
    if (!targetOtpEmail) {
      setError('Email address is required to verify your registration.');
      return;
    }
    if (isOtpExpired) {
      setError('This verification code has expired. Click "Resend verification code" to receive a new one.');
      return;
    }
    if (verifyInFlightRef.current || lastAttemptedOtpRef.current === combinedOtp) {
      return;
    }
    void verifyOtpCode(targetOtpEmail, combinedOtp);
  }, [mode, combinedOtp, targetOtpEmail, isOtpExpired, verifyOtpCode]);

  const handleOtpDigitChange = (index: number, rawValue: string) => {
    setError(null);
    const digitsOnly = rawValue.replace(/\D/g, '');
    if (!digitsOnly) {
      setOtpDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }

    if (digitsOnly.length > 1) {
      const next = [...otpDigits];
      for (let offset = 0; offset < digitsOnly.length && index + offset < 6; offset += 1) {
        next[index + offset] = digitsOnly[offset];
      }
      setOtpDigits(next);
      const focusIdx = Math.min(5, index + digitsOnly.length - 1);
      otpInputRefs.current[focusIdx]?.focus();
      return;
    }

    setOtpDigits((prev) => {
      const next = [...prev];
      next[index] = digitsOnly;
      return next;
    });
    if (index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (otpDigits[index]) {
        setOtpDigits((prev) => {
          const next = [...prev];
          next[index] = '';
          return next;
        });
      } else if (index > 0) {
        setOtpDigits((prev) => {
          const next = [...prev];
          next[index - 1] = '';
          return next;
        });
        otpInputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
      e.preventDefault();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
      e.preventDefault();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    setError(null);
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i += 1) {
      next[i] = pasted[i];
    }
    setOtpDigits(next);
    const targetIdx = Math.min(5, Math.max(0, pasted.length - 1));
    otpInputRefs.current[targetIdx]?.focus();
  };

  const handleResendOtp = async () => {
    if (!targetOtpEmail || resendBusy || busy || resendCooldownSeconds > 0) return;
    setError(null);
    setResendBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        email: string;
        expiresAt: string;
        resendAvailableAt: string;
        message: string;
      }>('/auth/resend-otp', {
        method: 'POST',
        body: { email: targetOtpEmail },
        skipRefresh: true,
      });
      lastAttemptedOtpRef.current = null;
      onPendingVerification?.({
        email: res.email,
        expiresAt: res.expiresAt,
        resendAvailableAt: res.resendAvailableAt,
      });
      setOtpDigits(['', '', '', '', '', '']);
      setNowMs(Date.now());
      onNotify('info', 'New code sent', `A fresh 6-digit code was sent to ${res.email}.`);
      setTimeout(() => otpInputRefs.current[0]?.focus(), 30);
    } catch (err) {
      const apiErr = err as { status?: number; code?: string; message?: string };
      if (
        (apiErr.status === 404 || apiErr.code === 'NotFound') &&
        pendingCredentials &&
        pendingCredentials.email.trim().toLowerCase() === targetOtpEmail
      ) {
        try {
          const regRes = await apiRequest<{
            ok: boolean;
            verificationRequired: boolean;
            email: string;
            expiresAt: string;
            resendAvailableAt: string;
          }>('/auth/register', {
            method: 'POST',
            body: pendingCredentials,
            skipRefresh: true,
          });
          lastAttemptedOtpRef.current = null;
          onPendingVerification?.({
            email: regRes.email,
            expiresAt: regRes.expiresAt,
            resendAvailableAt: regRes.resendAvailableAt,
          });
          setOtpDigits(['', '', '', '', '', '']);
          setNowMs(Date.now());
          onNotify('info', 'New code sent', `A fresh 6-digit code was sent to ${regRes.email}.`);
          setTimeout(() => otpInputRefs.current[0]?.focus(), 30);
          return;
        } catch (regErr) {
          setError((regErr as Error).message);
          return;
        }
      }
      setError(apiErr.message || 'Unable to resend verification code.');
    } finally {
      setResendBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'verify-otp') {
      if (!targetOtpEmail) {
        setError('Email address is required to verify your registration.');
        return;
      }
      if (!/^\d{6}$/.test(combinedOtp)) {
        setError('Enter all 6 digits to verify automatically.');
        return;
      }
      if (isOtpExpired) {
        setError('This verification code has expired. Click "Resend verification code" to receive a new one.');
        return;
      }
      if (!verifyInFlightRef.current && lastAttemptedOtpRef.current !== combinedOtp) {
        void verifyOtpCode(targetOtpEmail, combinedOtp);
      }
      return;
    }

    setError(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        const cleanEmail = email.trim().toLowerCase();
        setPendingCredentials({ name: name.trim(), email: cleanEmail, password });
        const res = await apiRequest<{
          ok: boolean;
          verificationRequired: boolean;
          email: string;
          expiresAt: string;
          resendAvailableAt: string;
          message: string;
        }>('/auth/register', {
          method: 'POST',
          body: { name, email, password },
          skipRefresh: true,
        });
        onNotify('info', 'Verification code sent', `Check ${res.email} for your 6-digit OTP.`);
        onPendingVerification?.({
          email: res.email,
          expiresAt: res.expiresAt,
          resendAvailableAt: res.resendAvailableAt,
        });
      } else if (mode === 'login') {
        const res = await apiRequest<{
          user: User;
          accessToken: string;
          refreshToken: string;
          workspaces: Workspace[];
        }>('/auth/login', {
          method: 'POST',
          body: { email, password },
          skipRefresh: true,
        });
        setAuthTokens(res.accessToken, res.refreshToken);
        onNotify('success', 'Signed in', `Welcome back, ${res.user.name}`);
        onAuthSuccess(res.user, res.workspaces);
      } else if (mode === 'verify-email') {
        await apiRequest('/auth/verify-email', {
          method: 'POST',
          body: { token },
          skipRefresh: true,
        });
        onNotify('success', 'Email verified', 'Your account email is now verified.');
        onNavigate('dashboard');
      } else if (mode === 'forgot-password') {
        const res = await apiRequest<{ ok: boolean; message: string }>(
          '/auth/forgot-password',
          {
            method: 'POST',
            body: { email },
            skipRefresh: true,
          }
        );
        setForgotSuccessMessage(res.message);
        onNotify('info', 'Reset link sent', res.message);
      } else if (mode === 'reset-password') {
        const cleanToken = resetToken.trim();
        if (!cleanToken || cleanToken.length < 10) {
          setError('Reset token is missing or invalid. Please open the link from your password reset email.');
          return;
        }
        if (
          password.length < 8 ||
          !/[A-Z]/.test(password) ||
          !/[a-z]/.test(password) ||
          !/[0-9]/.test(password)
        ) {
          setError('Password must be at least 8 characters and include uppercase, lowercase, and a number.');
          return;
        }
        if (password !== confirmPassword) {
          setError('Passwords do not match.');
          return;
        }
        const res = await apiRequest<{ ok: boolean; message?: string }>('/auth/reset-password', {
          method: 'POST',
          body: { token: cleanToken, newPassword: password, confirmPassword },
          skipRefresh: true,
        });
        setAuthTokens(null, null);
        setPassword('');
        setConfirmPassword('');
        setResetToken('');
        onClearResetToken?.();
        const successMsg =
          res.message || 'Your password has been updated. Redirecting you to sign in...';
        setResetSuccessMessage(successMsg);
        onNotify('success', 'Password updated', 'You can now sign in with your new password.');
      }
    } catch (err) {
      const apiErr = err as { status?: number; code?: string; data?: Record<string, unknown>; message?: string };
      if (
        mode === 'register' &&
        (apiErr.code === 'PendingVerificationExists' || apiErr.status === 409) &&
        typeof apiErr.data?.email === 'string' &&
        typeof apiErr.data?.expiresAt === 'string' &&
        typeof apiErr.data?.resendAvailableAt === 'string'
      ) {
        const pendingEmail = apiErr.data.email;
        const pendingExpiresAt = apiErr.data.expiresAt;
        const pendingResendAt = apiErr.data.resendAvailableAt;

        if (Date.parse(pendingResendAt) <= Date.now()) {
          try {
            const resent = await apiRequest<{
              ok: boolean;
              email: string;
              expiresAt: string;
              resendAvailableAt: string;
            }>('/auth/resend-otp', {
              method: 'POST',
              body: { email: pendingEmail },
              skipRefresh: true,
            });
            onNotify('info', 'New code sent', `A fresh 6-digit verification code was sent to ${resent.email}.`);
            onPendingVerification?.({
              email: resent.email,
              expiresAt: resent.expiresAt,
              resendAvailableAt: resent.resendAvailableAt,
            });
            return;
          } catch {
            // Fall back to existing pending verification state below
          }
        }

        onNotify('info', 'Verification pending', 'Enter the 6-digit code previously sent to your email.');
        onPendingVerification?.({
          email: pendingEmail,
          expiresAt: pendingExpiresAt,
          resendAvailableAt: pendingResendAt,
        });
        return;
      }
      setError(apiErr.message || 'Authentication request failed');
    } finally {
      setBusy(false);
    }
  };

  const titleMap = {
    register: 'Create your zenvoket account',
    'verify-otp': 'Verify your email address',
    login: 'Sign in to zenvoket',
    'verify-email': 'Verify your email address',
    'forgot-password': 'Reset your password',
    'reset-password': 'Choose a new password',
  };

  const subtitleMap = {
    register: 'Provision a multi-tenant workspace with isolated endpoints and keys.',
    'verify-otp': 'Enter the 6-digit security code sent to complete account creation.',
    login: 'Access your webhook pipelines, logs, and delivery inspector.',
    'verify-email': 'Confirm ownership of your account email address.',
    'forgot-password': 'Enter your email to receive a 60-minute single-use reset link.',
    'reset-password': 'Choose a strong new password for your account.',
  };

  const passwordChecks = {
    minLength: password.length >= 8,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasNumber: /[0-9]/.test(password),
  };
  const passwordCoreScore =
    Number(passwordChecks.minLength) +
    Number(passwordChecks.hasUpper) +
    Number(passwordChecks.hasLower) +
    Number(passwordChecks.hasNumber);
  const passwordBonus = password.length >= 12 || /[^A-Za-z0-9]/.test(password);
  const passwordStrengthLabel =
    password.length === 0
      ? ''
      : passwordCoreScore < 3
        ? 'Weak'
        : passwordCoreScore < 4
          ? 'Fair'
          : passwordBonus
            ? 'Strong'
            : 'Good';
  const hasValidResetToken = resetToken.trim().length >= 10;
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const resetFormReady =
    hasValidResetToken && passwordCoreScore === 4 && password === confirmPassword && !resetSuccessMessage;

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] flex flex-col justify-center py-12 px-4 sm:px-6">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <button
          type="button"
          onClick={() => onNavigate('landing')}
          className="flex items-center gap-2 text-base font-bold text-[#09090B] dark:text-[#FAFAFA] mx-auto font-display cursor-pointer"
        >
          <span className="w-6 h-6 rounded-md bg-[#8B5CF6]/15 border border-[#8B5CF6]/40 flex items-center justify-center text-[#8B5CF6]">
            <Lock className="w-3.5 h-3.5" />
          </span>
          zenvoket
        </button>
        <h1 className="mt-5 text-center text-2xl font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA]">
          {titleMap[mode]}
        </h1>
        <p className="mt-1.5 text-center text-xs sm:text-sm text-[#71717A] dark:text-[#A1A1AA]">
          {subtitleMap[mode]}
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md">
        <Card className="p-6 sm:p-8">
          {(mode === 'register' || mode === 'login') && (
            <div className="mb-5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={busy || oauthBusy !== null}
                  onClick={() => void startOAuth('google')}
                  className="inline-flex items-center justify-center gap-2 h-10 px-3 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  <span>
                    {oauthBusy === 'google'
                      ? 'Connecting...'
                      : mode === 'register'
                        ? 'Sign up with Google'
                        : 'Continue with Google'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={busy || oauthBusy !== null}
                  onClick={() => void startOAuth('github')}
                  className="inline-flex items-center justify-center gap-2 h-10 px-3 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <svg className="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12Z" />
                  </svg>
                  <span>
                    {oauthBusy === 'github'
                      ? 'Connecting...'
                      : mode === 'register'
                        ? 'Sign up with GitHub'
                        : 'Continue with GitHub'}
                  </span>
                </button>
              </div>

              <div className="relative flex items-center py-1">
                <div className="grow border-t border-[#E4E4E7] dark:border-[#27272A]" />
                <span className="mx-3 shrink text-[11px] uppercase tracking-wider text-[#71717A]">
                  or continue with email
                </span>
                <div className="grow border-t border-[#E4E4E7] dark:border-[#27272A]" />
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <FieldLabel htmlFor="auth-name">Full name</FieldLabel>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className={inputBaseClass}
                />
              </div>
            )}

            {(mode === 'register' || mode === 'login' || mode === 'forgot-password') && (
              <div>
                <FieldLabel htmlFor="auth-email">Email address</FieldLabel>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="engineer@company.com"
                  className={inputBaseClass}
                />
              </div>
            )}

            {mode === 'verify-otp' && (
              <div className="space-y-4">
                <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5]/70 dark:bg-[#101014] px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-[#71717A]">Verification code sent to</p>
                    <p className="text-xs font-mono font-medium text-[#09090B] dark:text-[#FAFAFA] truncate mt-0.5">
                      {targetOtpEmail || 'your email address'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('register')}
                    className="text-[11px] font-medium text-[#8B5CF6] hover:underline shrink-0 cursor-pointer"
                  >
                    Change
                  </button>
                </div>

                {!pendingVerification?.email && (
                  <div>
                    <FieldLabel htmlFor="otp-email">Email address</FieldLabel>
                    <input
                      id="otp-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="engineer@company.com"
                      className={inputBaseClass}
                    />
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <FieldLabel htmlFor="otp-digit-0">6-digit verification code</FieldLabel>
                    {expiresRemainingSeconds !== null && (
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          isOtpExpired
                            ? 'text-[#DC2626] dark:text-[#EF4444]'
                            : expiresRemainingSeconds <= 60
                              ? 'text-[#D97706] dark:text-[#F59E0B]'
                              : 'text-[#71717A] dark:text-[#A1A1AA]'
                        }`}
                      >
                        {isOtpExpired ? 'Expired' : `Expires in ${formatCountdown(expiresRemainingSeconds)}`}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-6 gap-2">
                    {otpDigits.map((digit, index) => (
                      <input
                        key={index}
                        id={`otp-digit-${index}`}
                        ref={(el) => {
                          otpInputRefs.current[index] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        autoComplete={index === 0 ? 'one-time-code' : 'off'}
                        maxLength={1}
                        aria-label={`Digit ${index + 1} of 6`}
                        disabled={busy}
                        value={digit}
                        onChange={(e) => handleOtpDigitChange(index, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(index, e)}
                        onPaste={handleOtpPaste}
                        className={`h-12 w-full rounded-lg border bg-white dark:bg-[#09090B] text-center text-lg font-mono font-semibold tabular-nums text-[#09090B] dark:text-[#FAFAFA] focus:outline-none focus:ring-2 transition-colors ${
                          error
                            ? 'border-[#EF4444] focus:border-[#EF4444] focus:ring-[#EF4444]/25'
                            : 'border-[#E4E4E7] dark:border-[#27272A] focus:border-[#8B5CF6] focus:ring-[#8B5CF6]/25'
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="text-[#71717A] dark:text-[#A1A1AA]">Didn&apos;t receive the email?</span>
                  <button
                    type="button"
                    disabled={resendBusy || resendCooldownSeconds > 0 || !targetOtpEmail}
                    onClick={() => void handleResendOtp()}
                    className={`font-medium tabular-nums transition-colors ${
                      resendBusy || resendCooldownSeconds > 0 || !targetOtpEmail
                        ? 'text-[#71717A] cursor-not-allowed'
                        : 'text-[#8B5CF6] hover:underline cursor-pointer'
                    }`}
                  >
                    {resendBusy
                      ? 'Sending...'
                      : resendCooldownSeconds > 0
                        ? `Resend code in ${resendCooldownSeconds}s`
                        : 'Resend verification code'}
                  </button>
                </div>
              </div>
            )}

            {mode === 'verify-email' && (
              <div>
                <FieldLabel htmlFor="auth-token">One-time token</FieldLabel>
                <input
                  id="auth-token"
                  type="text"
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Paste verification token"
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
            )}

            {mode === 'reset-password' && !hasValidResetToken && !resetSuccessMessage && (
              <div
                role="alert"
                className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-3 text-xs text-[#DC2626] dark:text-[#EF4444] space-y-2"
              >
                <p className="font-medium">
                  Reset token is missing or invalid. Please open the password reset link from your email.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('forgot-password')}
                  className="text-[#8B5CF6] hover:underline font-medium cursor-pointer"
                >
                  Request a new password reset link
                </button>
              </div>
            )}

            {(mode === 'register' || mode === 'login' || mode === 'reset-password') && (
              <div>
                <FieldLabel htmlFor="auth-password">
                  {mode === 'reset-password' ? 'New password' : 'Password'}
                </FieldLabel>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    disabled={mode === 'reset-password' && (!hasValidResetToken || Boolean(resetSuccessMessage))}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min 8 chars, upper, lower & digit"
                    className={`${inputBaseClass} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] p-1 cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {mode === 'reset-password' && (
                  <div className="mt-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#71717A] dark:text-[#A1A1AA]">Password strength</span>
                      {passwordStrengthLabel && (
                        <span
                          className={`font-medium ${
                            passwordStrengthLabel === 'Strong'
                              ? 'text-[#059669] dark:text-[#10B981]'
                              : passwordStrengthLabel === 'Good'
                                ? 'text-[#2563EB] dark:text-[#60A5FA]'
                                : passwordStrengthLabel === 'Fair'
                                  ? 'text-[#D97706] dark:text-[#F59E0B]'
                                  : 'text-[#DC2626] dark:text-[#EF4444]'
                          }`}
                        >
                          {passwordStrengthLabel}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                      {[1, 2, 3, 4].map((segment) => {
                        const active =
                          password.length > 0 &&
                          (passwordCoreScore >= segment ||
                            (segment === 4 && passwordCoreScore === 4 && passwordBonus));
                        const color =
                          passwordStrengthLabel === 'Strong'
                            ? 'bg-[#10B981]'
                            : passwordStrengthLabel === 'Good'
                              ? 'bg-[#3B82F6]'
                              : passwordStrengthLabel === 'Fair'
                                ? 'bg-[#F59E0B]'
                                : 'bg-[#EF4444]';
                        return (
                          <div
                            key={segment}
                            className={`h-1 rounded-full transition-colors ${
                              active ? color : 'bg-[#E4E4E7] dark:bg-[#27272A]'
                            }`}
                          />
                        );
                      })}
                    </div>
                    <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                      <li className={passwordChecks.minLength ? 'text-[#059669] dark:text-[#10B981]' : ''}>
                        {passwordChecks.minLength ? '✓' : '•'} 8+ characters
                      </li>
                      <li className={passwordChecks.hasUpper ? 'text-[#059669] dark:text-[#10B981]' : ''}>
                        {passwordChecks.hasUpper ? '✓' : '•'} Uppercase letter
                      </li>
                      <li className={passwordChecks.hasLower ? 'text-[#059669] dark:text-[#10B981]' : ''}>
                        {passwordChecks.hasLower ? '✓' : '•'} Lowercase letter
                      </li>
                      <li className={passwordChecks.hasNumber ? 'text-[#059669] dark:text-[#10B981]' : ''}>
                        {passwordChecks.hasNumber ? '✓' : '•'} Number (0-9)
                      </li>
                    </ul>
                  </div>
                )}
              </div>
            )}

            {mode === 'reset-password' && (
              <div>
                <FieldLabel htmlFor="auth-confirm-password">Confirm new password</FieldLabel>
                <div className="relative">
                  <input
                    id="auth-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    disabled={!hasValidResetToken || Boolean(resetSuccessMessage)}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your new password"
                    className={`${inputBaseClass} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] p-1 cursor-pointer"
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {confirmPassword.length > 0 && (
                  <p
                    className={`mt-1.5 text-[11px] font-medium ${
                      passwordsMatch
                        ? 'text-[#059669] dark:text-[#10B981]'
                        : 'text-[#DC2626] dark:text-[#EF4444]'
                    }`}
                  >
                    {passwordsMatch ? 'Passwords match' : 'Passwords do not match'}
                  </p>
                )}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#DC2626] dark:text-[#EF4444]"
              >
                {error}
              </div>
            )}

            {mode === 'forgot-password' && forgotSuccessMessage && (
              <div
                role="status"
                className="rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 px-3.5 py-3 text-xs text-[#059669] dark:text-[#10B981] space-y-1.5"
              >
                <p className="font-semibold">Check your email inbox</p>
                <p className="text-[#047857] dark:text-[#A7F3D0] leading-relaxed">
                  {forgotSuccessMessage} Reset links expire after 60 minutes.
                </p>
              </div>
            )}

            {mode === 'reset-password' && resetSuccessMessage && (
              <div
                role="status"
                className="rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 px-3.5 py-3 text-xs text-[#059669] dark:text-[#10B981] space-y-1.5"
              >
                <p className="font-semibold">Password reset successful</p>
                <p className="text-[#047857] dark:text-[#A7F3D0] leading-relaxed">
                  {resetSuccessMessage}
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="text-[#8B5CF6] hover:underline font-medium cursor-pointer"
                >
                  Continue to sign in now
                </button>
              </div>
            )}

            {mode === 'verify-otp' ? (
              <div className="flex items-center justify-center gap-2 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#101014] px-3 py-2.5 text-xs text-[#71717A] dark:text-[#A1A1AA]">
                {busy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8B5CF6]" />
                    <span className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                      Verifying code &amp; creating your workspace...
                    </span>
                  </>
                ) : isOtpExpired ? (
                  <span>Code expired — click &ldquo;Resend verification code&rdquo; above to get a new code.</span>
                ) : (
                  <span>Verification starts automatically as soon as all 6 digits are entered.</span>
                )}
              </div>
            ) : (
              <Button
                type="submit"
                variant="primary"
                disabled={
                  busy ||
                  oauthBusy !== null ||
                  (mode === 'reset-password' && !resetFormReady)
                }
                className="w-full h-10"
              >
                {busy
                  ? 'Please wait...'
                  : mode === 'register'
                    ? 'Continue & Send Code'
                    : mode === 'login'
                      ? 'Sign In'
                      : mode === 'verify-email'
                        ? 'Verify Email'
                        : mode === 'forgot-password'
                          ? 'Send Reset Link'
                          : 'Reset Password'}
              </Button>
            )}
          </form>

          <div className="mt-6 pt-4 border-t border-[#E4E4E7] dark:border-[#27272A] flex flex-wrap items-center justify-between gap-2 text-xs text-[#71717A] dark:text-[#A1A1AA]">
            {mode !== 'login' && (
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="hover:text-[#8B5CF6] transition-colors cursor-pointer"
              >
                Back to sign in
              </button>
            )}
            {mode === 'login' && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('register')}
                  className="hover:text-[#8B5CF6] transition-colors cursor-pointer"
                >
                  Create an account
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('forgot-password')}
                  className="hover:text-[#8B5CF6] transition-colors cursor-pointer"
                >
                  Forgot password?
                </button>
              </>
            )}
            {mode === 'register' && (
              <button
                type="button"
                onClick={() => onNavigate('verify-otp')}
                className="hover:text-[#8B5CF6] transition-colors cursor-pointer"
              >
                Have a 6-digit code?
              </button>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
