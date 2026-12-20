import React, { useState } from 'react';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Moon,
  Sun,
} from 'lucide-react';
import { apiRequest, getApiBaseUrl, setAuthTokens } from '../api';
import {
  BrandMark,
  Button,
  Card,
  CopyButton,
  FieldLabel,
  inputBaseClass,
} from '../components/UiPrimitives';
import type { RouteId, User, Workspace } from '../types';

const HERO_CURL_SNIPPET = `curl -X POST https://api.zenvoket.com/api/v1/events \\
  -H "Authorization: Bearer hr_live_your_api_key" \\
  -H "Idempotency-Key: order-created-ord_1042" \\
  -H "Content-Type: application/json" \\
  -d '{
    "type": "order.created",
    "data": {
      "orderId": "ord_1042",
      "amount": 2490,
      "currency": "USD"
    }
  }'`;

const QUICKSTART_JS_SNIPPET = `// Send an event from your backend whenever important state changes
const response = await fetch('https://api.zenvoket.com/api/v1/events', {
  method: 'POST',
  headers: {
    'Authorization': \`Bearer \${process.env.ZENVOKET_API_KEY}\`,
    'Idempotency-Key': 'order-created-ord_1042',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    type: 'order.created',
    data: {
      orderId: 'ord_1042',
      amount: 2490,
      currency: 'USD',
      customerEmail: 'buyer@example.com',
    },
  }),
});

if (!response.ok) {
  throw new Error(\`Event ingestion failed: HTTP \${response.status}\`);
}

// 201 Created for new events, 200 OK when Idempotency-Key matches an existing event
const { eventId, deduplicated, scheduling } = await response.json();
console.log({ eventId, deduplicated, matchedEndpoints: scheduling.matchedEndpoints });`;

const DELIVERY_STEPS = [
  {
    step: '01',
    title: 'Receive Event',
    description: 'Your app sends a JSON event once over HTTP POST with an optional idempotency key.',
  },
  {
    step: '02',
    title: 'Queue',
    description: 'Events and matched deliveries are saved atomically so nothing is dropped.',
  },
  {
    step: '03',
    title: 'Deliver',
    description: 'Requests are signed with HMAC-SHA256 and sent to subscribed customer endpoints.',
  },
  {
    step: '04',
    title: 'Retry',
    description: 'Timeouts and 5xx errors retry automatically with exponential backoff.',
  },
  {
    step: '05',
    title: 'Track',
    description: 'Inspect status codes, latency, and replay dead-letter deliveries in one click.',
  },
];

const CORE_BENEFITS = [
  {
    title: 'Reliable delivery',
    description:
      'Prevent duplicate events with Idempotency-Key. Temporary endpoint outages trigger automatic backoff retries and circuit breakers, and exhausted attempts move safely to the dead-letter queue for replay.',
  },
  {
    title: 'Webhook security',
    description:
      'Every outbound request includes a timestamped HMAC-SHA256 signature with dual-secret rotation support. HTTPS enforcement and private-IP blocking protect your infrastructure from outbound misuse.',
  },
  {
    title: 'Delivery tracking',
    description:
      'Review every delivery attempt, HTTP status, roundtrip latency, and redacted headers from a single console. Configure alert rules to catch failing endpoints before customers notice.',
  },
  {
    title: 'Developer experience',
    description:
      'Integrate with standard HTTP or the Node.js SDK in minutes. Test safely with the built-in Test Receiver or Local Agent CLI, and manage teams with isolated workspaces and scoped API keys.',
  },
];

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
      {/* Top Bar */}
      <header className="border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA]/90 dark:bg-[#09090B]/90 backdrop-blur-xs sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => onNavigate('landing')}
            className="flex items-center gap-2 text-sm font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap shrink-0 font-display cursor-pointer"
          >
            <BrandMark size="sm" />
            <span>Zenvoket</span>
          </button>

          <nav
            aria-label="Landing navigation"
            className="hidden md:flex items-center gap-6 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]"
          >
            <a
              href="#how-it-works"
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0"
            >
              How it works
            </a>
            <a
              href="#benefits"
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0"
            >
              Benefits
            </a>
            <a
              href="#quickstart"
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors whitespace-nowrap shrink-0"
            >
              Quickstart
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {!isAuthenticated && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onNavigate('login')}
              >
                Sign In
              </Button>
            )}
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
        {/* 1. Hero */}
        <section className="max-w-6xl mx-auto px-6 pt-16 pb-20 lg:pt-24 lg:pb-24 grid lg:grid-cols-12 gap-12 lg:gap-14 items-center">
          <div className="lg:col-span-6">
            <h1 className="text-4xl sm:text-5xl lg:text-[52px] font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA] leading-[1.06] text-balance">
              Send events once. We handle webhook delivery.
            </h1>
            <p className="mt-5 text-base sm:text-[17px] text-[#52525B] dark:text-[#A1A1AA] max-w-lg leading-relaxed">
              Zenvoket is webhook delivery infrastructure for developers. Send an event to one API endpoint, and we queue, sign, deliver, retry, and log every webhook to your customers.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="primary"
                onClick={() => onNavigate(isAuthenticated ? 'dashboard' : 'register')}
              >
                {isAuthenticated ? 'Open Console' : 'Get Started'}
                <ArrowRight className="w-4 h-4" />
              </Button>
              {isAuthenticated ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => onNavigate('docs')}
                >
                  Read Documentation
                </Button>
              ) : (
                <a
                  href="#quickstart"
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-4 text-xs sm:text-sm font-medium rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] text-[#09090B] dark:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] transition-colors duration-150 whitespace-nowrap shrink-0"
                >
                  Read Documentation
                </a>
              )}
            </div>
            <p className="mt-6 text-xs text-[#71717A] dark:text-[#A1A1AA]">
              HMAC-SHA256 signed <span aria-hidden="true" className="mx-1.5">·</span> Automatic retries{' '}
              <span aria-hidden="true" className="mx-1.5">·</span> Dead-letter replay
            </p>
          </div>

          <div className="lg:col-span-6">
            <div className="rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5]/70 dark:bg-[#0D0D10] flex items-center justify-between gap-3">
                <span className="text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">
                  POST /api/v1/events
                </span>
                <CopyButton value={HERO_CURL_SNIPPET} label="Copy" />
              </div>
              <pre className="p-4 sm:p-5 text-xs font-mono text-[#09090B] dark:text-[#D4D4D8] overflow-x-auto leading-relaxed">
                {HERO_CURL_SNIPPET}
              </pre>
            </div>
          </div>
        </section>

        {/* 2. How It Works */}
        <section
          id="how-it-works"
          className="border-t border-[#E4E4E7] dark:border-[#27272A] py-16 lg:py-24"
        >
          <div className="max-w-6xl mx-auto px-6">
            <div className="max-w-2xl">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA]">
                How it works
              </h2>
              <p className="mt-2.5 text-sm sm:text-base text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                Stop building custom retry workers and delivery logs in every service. Send events to Zenvoket once, and we handle outbound delivery to every subscribed endpoint.
              </p>
            </div>

            {/* Architecture Diagram */}
            <figure
              aria-label="Webhook delivery flow from your application through Zenvoket to customer endpoints"
              className="mt-10 rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] p-6 sm:p-8"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 md:gap-6">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-[#71717A] dark:text-[#A1A1AA]">Source</p>
                  <p className="mt-1 text-base font-semibold text-[#09090B] dark:text-[#FAFAFA] font-display">
                    Your Application
                  </p>
                  <p className="mt-1 text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">
                    POST /api/v1/events
                  </p>
                </div>

                <div
                  aria-hidden="true"
                  className="flex md:flex-1 items-center gap-2 text-[#A1A1AA] dark:text-[#52525B]"
                >
                  <span className="hidden md:block h-px flex-1 bg-[#E4E4E7] dark:bg-[#27272A]" />
                  <ArrowRight className="w-4 h-4 rotate-90 md:rotate-0 shrink-0 text-[#52525B] dark:text-[#A1A1AA]" />
                  <span className="hidden md:block h-px flex-1 bg-[#E4E4E7] dark:bg-[#27272A]" />
                </div>

                <div className="flex-1 min-w-0 md:text-center">
                  <p className="text-xs font-medium text-[#71717A] dark:text-[#A1A1AA]">Relay</p>
                  <p className="mt-1 text-base font-semibold text-[#09090B] dark:text-[#FAFAFA] font-display">
                    Zenvoket
                  </p>
                  <p className="mt-1 text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">
                    Queue · Sign · Retry
                  </p>
                </div>

                <div
                  aria-hidden="true"
                  className="flex md:flex-1 items-center gap-2 text-[#A1A1AA] dark:text-[#52525B]"
                >
                  <span className="hidden md:block h-px flex-1 bg-[#E4E4E7] dark:bg-[#27272A]" />
                  <ArrowRight className="w-4 h-4 rotate-90 md:rotate-0 shrink-0 text-[#52525B] dark:text-[#A1A1AA]" />
                  <span className="hidden md:block h-px flex-1 bg-[#E4E4E7] dark:bg-[#27272A]" />
                </div>

                <div className="flex-1 min-w-0 md:text-right">
                  <p className="text-xs font-medium text-[#71717A] dark:text-[#A1A1AA]">Destination</p>
                  <p className="mt-1 text-base font-semibold text-[#09090B] dark:text-[#FAFAFA] font-display">
                    Customer Webhook Endpoint
                  </p>
                  <p className="mt-1 text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">
                    HTTPS POST + HMAC signature
                  </p>
                </div>
              </div>
            </figure>

            {/* 5-Step Pipeline */}
            <ol className="mt-10 grid sm:grid-cols-2 lg:grid-cols-5 gap-6 lg:gap-8">
              {DELIVERY_STEPS.map((item) => (
                <li
                  key={item.step}
                  className="pt-4 border-t border-[#E4E4E7] dark:border-[#27272A]"
                >
                  <span className="text-xs font-mono tabular-nums text-[#71717A] dark:text-[#71717A]">
                    {item.step}
                  </span>
                  <h3 className="mt-1.5 text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-xs sm:text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                    {item.description}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 3. Core Benefits */}
        <section
          id="benefits"
          className="border-t border-[#E4E4E7] dark:border-[#27272A] py-16 lg:py-24"
        >
          <div className="max-w-6xl mx-auto px-6">
            <div className="max-w-2xl">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA]">
                Built for dependable webhook delivery
              </h2>
              <p className="mt-2.5 text-sm sm:text-base text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                Replace fragile background scripts with predictable delivery, verification, and visibility across every customer endpoint.
              </p>
            </div>

            <div className="mt-12 grid md:grid-cols-2 gap-x-12 gap-y-10">
              {CORE_BENEFITS.map((benefit, index) => (
                <div
                  key={benefit.title}
                  className="pt-5 border-t border-[#E4E4E7] dark:border-[#27272A]"
                >
                  <h3 className="text-base font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                    <span className="font-mono text-xs tabular-nums text-[#71717A] mr-2.5">
                      0{index + 1}
                    </span>
                    {benefit.title}
                  </h3>
                  <p className="mt-2.5 text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed max-w-prose">
                    {benefit.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 4. Developer Quickstart */}
        <section
          id="quickstart"
          className="border-t border-[#E4E4E7] dark:border-[#27272A] py-16 lg:py-24"
        >
          <div className="max-w-6xl mx-auto px-6 grid lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            <div className="lg:col-span-5">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA]">
                Developer quickstart
              </h2>
              <p className="mt-2.5 text-sm sm:text-base text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                Send your first event using standard JavaScript fetch—no extra dependencies required. Pass an idempotency key so retries from your app never create duplicate deliveries.
              </p>

              <ol className="mt-6 space-y-3 text-sm text-[#52525B] dark:text-[#A1A1AA]">
                <li className="flex gap-3">
                  <span className="font-mono text-xs tabular-nums text-[#71717A] pt-0.5 shrink-0">
                    1.
                  </span>
                  <span>
                    Create a workspace and generate an API key with{' '}
                    <code className="font-mono text-xs text-[#09090B] dark:text-[#FAFAFA]">
                      events:write
                    </code>{' '}
                    access.
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono text-xs tabular-nums text-[#71717A] pt-0.5 shrink-0">
                    2.
                  </span>
                  <span>Add a destination endpoint (or use the built-in Test Receiver).</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono text-xs tabular-nums text-[#71717A] pt-0.5 shrink-0">
                    3.
                  </span>
                  <span>
                    Call{' '}
                    <code className="font-mono text-xs text-[#09090B] dark:text-[#FAFAFA]">
                      POST /api/v1/events
                    </code>{' '}
                    and track every delivery attempt in real time.
                  </span>
                </li>
              </ol>

              <div className="mt-7">
                <button
                  type="button"
                  onClick={() => onNavigate('docs')}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-[#09090B] dark:text-[#FAFAFA] hover:underline underline-offset-4 cursor-pointer"
                >
                  <span>Read the full documentation</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                {!isAuthenticated && (
                  <p className="mt-1.5 text-xs text-[#71717A] dark:text-[#A1A1AA]">
                    Includes interactive event sender, SDK verification examples, and error reference (sign-in required).
                  </p>
                )}
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5]/70 dark:bg-[#0D0D10] flex items-center justify-between gap-3">
                  <span className="text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">
                    send-event.js
                  </span>
                  <CopyButton value={QUICKSTART_JS_SNIPPET} label="Copy" />
                </div>
                <pre className="p-4 sm:p-5 text-xs font-mono text-[#09090B] dark:text-[#D4D4D8] overflow-x-auto leading-relaxed">
                  {QUICKSTART_JS_SNIPPET}
                </pre>
              </div>
              <p className="mt-3 text-xs text-[#71717A] dark:text-[#A1A1AA]">
                Using Node.js or TypeScript?{' '}
                <code className="font-mono text-[#52525B] dark:text-[#D4D4D8]">
                  ZenvoketClient
                </code>{' '}
                and{' '}
                <code className="font-mono text-[#52525B] dark:text-[#D4D4D8]">
                  constructEvent
                </code>{' '}
                are included in{' '}
                <code className="font-mono text-[#52525B] dark:text-[#D4D4D8]">
                  @zenvoket/sdk-node
                </code>
                .
              </p>
            </div>
          </div>
        </section>

        {/* 5. Final CTA */}
        <section className="border-t border-[#E4E4E7] dark:border-[#27272A] py-16 lg:py-24">
          <div className="max-w-3xl mx-auto px-6 text-center">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA]">
              Start delivering webhooks reliably
            </h2>
            <p className="mt-3 text-sm sm:text-base text-[#52525B] dark:text-[#A1A1AA] max-w-xl mx-auto leading-relaxed">
              Create your first workspace, add a webhook endpoint, and send a signed test event in minutes.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <Button
                type="button"
                variant="primary"
                onClick={() => onNavigate(isAuthenticated ? 'dashboard' : 'register')}
              >
                {isAuthenticated ? 'Open Console' : 'Create your first workspace'}
                <ArrowRight className="w-4 h-4" />
              </Button>
              {!isAuthenticated && (
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="text-sm font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Already have an account? Sign in
                </button>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E4E4E7] dark:border-[#27272A] py-8">
        <div className="max-w-6xl mx-auto px-6 flex flex-wrap items-center justify-between gap-4 text-xs text-[#71717A]">
          <span className="font-medium text-[#52525B] dark:text-[#A1A1AA]">Zenvoket</span>
          <div className="flex flex-wrap items-center gap-5">
            <a
              href="#how-it-works"
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors whitespace-nowrap"
            >
              How it works
            </a>
            <a
              href="#quickstart"
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors whitespace-nowrap"
            >
              Quickstart
            </a>
            <button
              type="button"
              onClick={() => onNavigate('login')}
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer whitespace-nowrap"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onNavigate('register')}
              className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer whitespace-nowrap"
            >
              Register
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle color theme"
              className="inline-flex items-center gap-1.5 hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer whitespace-nowrap"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Light' : 'Dark'}</span>
            </button>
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
  const oauthPopupRef = React.useRef<Window | null>(null);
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
          res.isNewUser ? `Welcome to Zenvoket, ${res.user.name}` : `Welcome back, ${res.user.name}`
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
    const configuredTrusted = String(import.meta.env?.VITE_TRUSTED_OAUTH_ORIGINS || '')
      .split(',')
      .map((entry) => entry.trim().replace(/\/+$/, ''))
      .filter((entry) => Boolean(entry) && !entry.includes('*'));

    const isAllowedOrigin = (origin: string) => {
      if (origin === window.location.origin) return true;
      try {
        const normalized = new URL(origin).origin;
        const apiBase = getApiBaseUrl();
        if (apiBase.startsWith('http://') || apiBase.startsWith('https://')) {
          if (new URL(apiBase).origin === normalized) return true;
        }
        return configuredTrusted.includes(normalized);
      } catch {
        return false;
      }
    };

    const onMessage = (
      event: MessageEvent<{
        type?: string;
        ok?: boolean;
        provider?: 'google' | 'github';
        purpose?: 'login' | 'delete_reauth';
        exchangeCode?: string;
        error?: string;
      }>
    ) => {
      if (!isAllowedOrigin(event.origin)) return;
      if (oauthPopupRef.current && event.source !== oauthPopupRef.current) return;
      const data = event.data;
      if (!data || data.type !== 'ZENVOKET_OAUTH_RESULT') return;
      if (data.purpose === 'delete_reauth') return;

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
    oauthPopupRef.current = popup;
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
      setError('This verification code has expired. Click "Resend code" to receive a new one.');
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
        setError('This verification code has expired. Click "Resend code" to receive a new one.');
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
        onNotify('info', 'Verification code sent', `Check ${res.email} for your 6-digit code.`);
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
        setForgotSuccessMessage(null);
        const res = await apiRequest<{ ok: boolean; message: string }>(
          '/auth/forgot-password',
          {
            method: 'POST',
            body: { email: email.trim() },
            skipRefresh: true,
          }
        );
        setForgotSuccessMessage(res.message);
        onNotify('info', 'Reset link sent', res.message);
      } else if (mode === 'reset-password') {
        const cleanToken = resetToken.trim();
        if (!cleanToken || cleanToken.length < 10) {
          setError('Reset token is missing or invalid. Please open the link from your reset email.');
          return;
        }
        if (
          password.length < 8 ||
          !/[A-Z]/.test(password) ||
          !/[a-z]/.test(password) ||
          !/[0-9]/.test(password)
        ) {
          setError('Password must be at least 8 characters with uppercase, lowercase, and a number.');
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
          res.message || 'Your password has been updated. Redirecting to sign in...';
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
            onNotify('info', 'New code sent', `A fresh 6-digit code was sent to ${resent.email}.`);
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

        onNotify('info', 'Verification pending', 'Enter the 6-digit code sent to your email.');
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
    register: 'Create your account',
    'verify-otp': 'Check your email',
    login: 'Sign in to Zenvoket',
    'verify-email': 'Confirm your email token',
    'forgot-password': 'Reset your password',
    'reset-password': 'Choose a new password',
  };

  const subtitleMap = {
    register: 'Create a workspace to start sending and inspecting webhooks.',
    'verify-otp': 'Enter the 6-digit code sent to complete signup.',
    login: 'Sign in to manage endpoints, events, and deliveries.',
    'verify-email': 'Paste the verification token sent to your inbox.',
    'forgot-password': 'We will email you a single-use link to reset your password.',
    'reset-password': 'Enter a new password for your account.',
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
  const showStrengthMeter = mode === 'reset-password' || (mode === 'register' && password.length > 0);

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] flex flex-col justify-center py-12 px-4 sm:px-6">
      <div className="sm:mx-auto sm:w-full sm:max-w-sm">
        <button
          type="button"
          onClick={() => onNavigate('landing')}
          className="flex items-center gap-2 text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA] mx-auto font-display cursor-pointer"
        >
          <BrandMark size="md" />
          <span>Zenvoket</span>
        </button>
        <h1 className="mt-6 text-center text-2xl font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA]">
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
                  className="inline-flex items-center justify-center gap-2 h-9 px-3 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
                  <span>{oauthBusy === 'google' ? 'Connecting...' : 'Google'}</span>
                </button>

                <button
                  type="button"
                  disabled={busy || oauthBusy !== null}
                  onClick={() => void startOAuth('github')}
                  className="inline-flex items-center justify-center gap-2 h-9 px-3 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <svg className="w-3.5 h-3.5 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12Z" />
                  </svg>
                  <span>{oauthBusy === 'github' ? 'Connecting...' : 'GitHub'}</span>
                </button>
              </div>

              <div className="relative flex items-center py-1">
                <div className="grow border-t border-[#E4E4E7] dark:border-[#27272A]" />
                <span className="mx-3 shrink text-[11px] text-[#71717A]">or continue with email</span>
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
                {pendingVerification?.email ? (
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E4E4E7] dark:border-[#27272A]">
                    <div className="min-w-0">
                      <p className="text-[11px] text-[#71717A]">Code sent to</p>
                      <p className="text-xs font-mono font-medium text-[#09090B] dark:text-[#FAFAFA] truncate">
                        {pendingVerification.email}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('register')}
                      className="text-xs text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:underline shrink-0 cursor-pointer"
                    >
                      Change
                    </button>
                  </div>
                ) : (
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
                    <FieldLabel htmlFor="otp-digit-0">6-digit code</FieldLabel>
                    {expiresRemainingSeconds !== null && (
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          isOtpExpired
                            ? 'text-[#DC2626] dark:text-[#F87171]'
                            : expiresRemainingSeconds <= 60
                              ? 'text-[#B45309] dark:text-[#FBBF24]'
                              : 'text-[#71717A]'
                        }`}
                      >
                        {isOtpExpired ? 'Expired' : `Expires ${formatCountdown(expiresRemainingSeconds)}`}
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
                        className={`h-12 w-full rounded-lg border bg-white dark:bg-[#09090B] text-center text-lg font-mono font-semibold tabular-nums text-[#09090B] dark:text-[#FAFAFA] focus:outline-none transition-colors ${
                          error
                            ? 'border-[#DC2626] dark:border-[#EF4444]'
                            : 'border-[#E4E4E7] dark:border-[#27272A] focus:border-[#09090B] dark:focus:border-[#FAFAFA]'
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="text-[#71717A]">Didn&apos;t receive it?</span>
                  <button
                    type="button"
                    disabled={resendBusy || resendCooldownSeconds > 0 || !targetOtpEmail}
                    onClick={() => void handleResendOtp()}
                    className={`font-medium tabular-nums transition-colors ${
                      resendBusy || resendCooldownSeconds > 0 || !targetOtpEmail
                        ? 'text-[#A1A1AA] dark:text-[#52525B] cursor-not-allowed'
                        : 'text-[#09090B] dark:text-[#FAFAFA] hover:underline cursor-pointer'
                    }`}
                  >
                    {resendBusy
                      ? 'Sending...'
                      : resendCooldownSeconds > 0
                        ? `Resend in ${resendCooldownSeconds}s`
                        : 'Resend code'}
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
                className="rounded-lg bg-[#FEE2E2]/50 dark:bg-[#DC2626]/10 px-3.5 py-3 text-xs text-[#DC2626] dark:text-[#F87171] space-y-2"
              >
                <p className="font-medium">
                  Reset token is missing or invalid. Open the link from your reset email.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('forgot-password')}
                  className="text-[#09090B] dark:text-[#FAFAFA] underline font-medium cursor-pointer"
                >
                  Request a new link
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
                    placeholder={mode === 'login' ? 'Enter your password' : 'Min 8 chars, upper, lower & digit'}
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

                {showStrengthMeter && (
                  <div className="mt-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#71717A]">Password strength</span>
                      {passwordStrengthLabel && (
                        <span
                          className={`font-medium ${
                            passwordStrengthLabel === 'Strong' || passwordStrengthLabel === 'Good'
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : passwordStrengthLabel === 'Fair'
                                ? 'text-[#B45309] dark:text-[#FBBF24]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          {passwordStrengthLabel}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-4 gap-1" aria-hidden="true">
                      {[1, 2, 3, 4].map((segment) => {
                        const active =
                          password.length > 0 &&
                          (passwordCoreScore >= segment ||
                            (segment === 4 && passwordCoreScore === 4 && passwordBonus));
                        const color =
                          passwordStrengthLabel === 'Strong' || passwordStrengthLabel === 'Good'
                            ? 'bg-[#16A34A] dark:bg-[#22C55E]'
                            : passwordStrengthLabel === 'Fair'
                              ? 'bg-[#D97706] dark:bg-[#F59E0B]'
                              : 'bg-[#DC2626] dark:bg-[#EF4444]';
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
                    <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-[#71717A]">
                      <li className={passwordChecks.minLength ? 'text-[#15803D] dark:text-[#4ADE80]' : ''}>
                        {passwordChecks.minLength ? '✓' : '·'} 8+ characters
                      </li>
                      <li className={passwordChecks.hasUpper ? 'text-[#15803D] dark:text-[#4ADE80]' : ''}>
                        {passwordChecks.hasUpper ? '✓' : '·'} Uppercase letter
                      </li>
                      <li className={passwordChecks.hasLower ? 'text-[#15803D] dark:text-[#4ADE80]' : ''}>
                        {passwordChecks.hasLower ? '✓' : '·'} Lowercase letter
                      </li>
                      <li className={passwordChecks.hasNumber ? 'text-[#15803D] dark:text-[#4ADE80]' : ''}>
                        {passwordChecks.hasNumber ? '✓' : '·'} Number (0–9)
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
                        ? 'text-[#15803D] dark:text-[#4ADE80]'
                        : 'text-[#DC2626] dark:text-[#F87171]'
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
                className="rounded-lg bg-[#FEE2E2]/50 dark:bg-[#DC2626]/10 px-3 py-2 text-xs text-[#DC2626] dark:text-[#F87171]"
              >
                {error}
              </div>
            )}

            {mode === 'forgot-password' && forgotSuccessMessage && (
              <div
                role="status"
                className="rounded-lg bg-[#DCFCE7]/50 dark:bg-[#16A34A]/10 px-3.5 py-3 text-xs text-[#15803D] dark:text-[#4ADE80] space-y-1"
              >
                <p className="font-medium">Check your email inbox</p>
                <p className="text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                  {forgotSuccessMessage} Reset links expire after 60 minutes.
                </p>
              </div>
            )}

            {mode === 'reset-password' && resetSuccessMessage && (
              <div
                role="status"
                className="rounded-lg bg-[#DCFCE7]/50 dark:bg-[#16A34A]/10 px-3.5 py-3 text-xs text-[#15803D] dark:text-[#4ADE80] space-y-1.5"
              >
                <p className="font-medium">Password updated</p>
                <p className="text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                  {resetSuccessMessage}
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="text-[#09090B] dark:text-[#FAFAFA] underline font-medium cursor-pointer"
                >
                  Sign in now
                </button>
              </div>
            )}

            {mode === 'verify-otp' ? (
              <div className="flex items-center justify-center gap-2 pt-1 text-xs text-[#71717A]">
                {busy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#09090B] dark:text-[#FAFAFA]" />
                    <span className="text-[#09090B] dark:text-[#FAFAFA]">Verifying code...</span>
                  </>
                ) : isOtpExpired ? (
                  <span>Code expired. Request a new code above.</span>
                ) : (
                  <span>Verifies automatically when all 6 digits are entered.</span>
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
                    ? 'Continue'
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

          <div className="mt-6 pt-4 border-t border-[#E4E4E7] dark:border-[#27272A] flex flex-wrap items-center justify-between gap-2 text-xs text-[#71717A]">
            {mode !== 'login' && (
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
              >
                Back to sign in
              </button>
            )}
            {mode === 'login' && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('register')}
                  className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  Create an account
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('forgot-password')}
                  className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  Forgot password?
                </button>
              </>
            )}
            {mode === 'register' && (
              <button
                type="button"
                onClick={() => onNavigate('verify-otp')}
                className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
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
