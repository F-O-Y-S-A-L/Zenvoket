import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Info,
  RefreshCw,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';

export interface ToastMessage {
  id: string;
  kind: 'success' | 'error' | 'info';
  title: string;
  detail?: string;
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className="pointer-events-auto flex items-start justify-between gap-3 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] px-4 py-3 shadow-lg transition-all duration-150"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {t.kind === 'success' && <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />}
            {t.kind === 'error' && <XCircle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />}
            {t.kind === 'info' && <Info className="w-4 h-4 text-[#3B82F6] shrink-0 mt-0.5" />}
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">{t.title}</p>
              {t.detail && (
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5 break-words leading-relaxed">
                  {t.detail}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] shrink-0 p-0.5 rounded transition-colors"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  const base =
    'inline-flex items-center justify-center gap-1.5 font-medium rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 disabled:opacity-50 disabled:pointer-events-none cursor-pointer';
  const sizes: Record<ButtonSize, string> = {
    sm: 'h-8 px-3 text-xs',
    md: 'h-9 px-4 text-xs sm:text-sm',
  };
  const variants: Record<ButtonVariant, string> = {
    primary:
      'bg-[#8B5CF6] text-white hover:bg-[#7C3AED] border border-transparent shadow-xs',
    secondary:
      'bg-white dark:bg-[#1C1C22] text-[#09090B] dark:text-[#FAFAFA] border border-[#E4E4E7] dark:border-[#27272A] hover:bg-[#F4F4F5] dark:hover:bg-[#27272A]/70',
    ghost:
      'bg-transparent text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] border border-transparent',
    danger:
      'bg-[#EF4444] text-white hover:bg-[#DC2626] border border-transparent',
  };

  return (
    <button className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Card({
  className = '',
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] ${className}`}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  description,
  actions,
  className = '',
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`px-5 py-4 border-b border-[#E4E4E7] dark:border-[#27272A] flex flex-wrap items-center justify-between gap-3 ${className}`}
    >
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">{title}</h2>
        {description && (
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">{description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 pb-1">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA]">
          {title}
        </h1>
        {description && (
          <div className="text-xs sm:text-sm text-[#52525B] dark:text-[#A1A1AA] mt-1">
            {description}
          </div>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export const inputBaseClass =
  'w-full rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#09090B] px-3 py-2 text-sm text-[#09090B] dark:text-[#FAFAFA] placeholder:text-[#71717A] transition-colors duration-150 focus:outline-none focus:border-[#8B5CF6] disabled:opacity-50';

export function FieldLabel({
  children,
  htmlFor,
}: {
  children: React.ReactNode;
  htmlFor?: string;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="block text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] mb-1.5"
    >
      {children}
    </label>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'sm',
}: {
  options: Array<{ value: NoInfer<T>; label: string }>;
  value: T;
  onChange: (value: NoInfer<T>) => void;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      role="tablist"
      className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F4F4F5] dark:bg-[#101014] border border-[#E4E4E7] dark:border-[#27272A]"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`${
              size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs sm:text-sm'
            } font-medium rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? 'bg-white dark:bg-[#1C1C22] text-[#09090B] dark:text-[#FAFAFA] shadow-xs'
                : 'text-[#71717A] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function StatusText({ status }: { status: string }) {
  const norm = status.toLowerCase();
  if (
    norm === 'succeeded' ||
    norm === 'delivered' ||
    norm === 'enabled' ||
    norm === 'closed' ||
    norm === 'ok' ||
    norm === 'ready' ||
    norm === 'accepted' ||
    norm === 'recovered'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#059669] dark:text-[#10B981] whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span className="capitalize">{status.replace('_', ' ')}</span>
      </span>
    );
  }
  if (
    norm === 'retrying' ||
    norm === 'replaying' ||
    norm === 'half-open' ||
    norm === 'partial_failure' ||
    norm === 'warning'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D97706] dark:text-[#F59E0B] whitespace-nowrap">
        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
        <span className="capitalize">{status.replace('_', ' ')}</span>
      </span>
    );
  }
  if (norm === 'queued' || norm === 'processing') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] dark:text-[#3B82F6] whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span className="capitalize">{status.replace('_', ' ')}</span>
      </span>
    );
  }
  if (norm === 'info') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] dark:text-[#3B82F6] whitespace-nowrap">
        <Info className="w-3.5 h-3.5 shrink-0" />
        <span className="capitalize">{status.replace('_', ' ')}</span>
      </span>
    );
  }
  if (
    norm === 'dlq' ||
    norm === 'in_dlq' ||
    norm === 're_failed' ||
    norm === 'failed' ||
    norm === 'open' ||
    norm === 'revoked' ||
    norm === 'critical'
  ) {
    const label =
      norm === 'dlq'
        ? 'DLQ'
        : norm === 'in_dlq'
          ? 'In DLQ'
          : norm === 're_failed'
            ? 'Re-Failed'
            : status.replace('_', ' ');
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#DC2626] dark:text-[#EF4444] whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span className={norm === 'dlq' || norm === 'in_dlq' || norm === 're_failed' ? '' : 'capitalize'}>
          {label}
        </span>
      </span>
    );
  }
  if (norm === 'cancelled' || norm === 'disabled') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#71717A] dark:text-[#A1A1AA] whitespace-nowrap">
        <Ban className="w-3.5 h-3.5 shrink-0" />
        <span className="capitalize">{status.replace('_', ' ')}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#71717A] dark:text-[#A1A1AA] whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 shrink-0" />
      <span className="capitalize">{status.replace('_', ' ')}</span>
    </span>
  );
}

export function CopyButton({
  value,
  label = 'Copy',
  className = '',
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#1C1C22] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${className}`}
    >
      {copied ? <Check className="w-3.5 h-3.5 text-[#10B981]" /> : <Copy className="w-3.5 h-3.5" />}
      {copied ? 'Copied' : label}
    </button>
  );
}

function renderHighlightedJsonLine(line: string): React.ReactNode {
  const keyMatch = line.match(/^(\s*)"([^"]+)"(\s*:\s*)(.*)$/);
  if (keyMatch) {
    const [, indent, key, colon, rest] = keyMatch;
    return (
      <>
        <span>{indent}</span>
        <span className="text-[#7C3AED] dark:text-[#A78BFA]">"{key}"</span>
        <span className="text-[#71717A]">{colon}</span>
        {renderJsonValueToken(rest)}
      </>
    );
  }
  return renderJsonValueToken(line);
}

function renderJsonValueToken(raw: string): React.ReactNode {
  const trimmed = raw.trim();
  const trailingComma = trimmed.endsWith(',') ? ',' : '';
  const core = trailingComma ? trimmed.slice(0, -1) : trimmed;
  const leadingSpace = raw.slice(0, raw.indexOf(trimmed));

  if (core.startsWith('"') && core.endsWith('"')) {
    return (
      <>
        {leadingSpace}
        <span className="text-[#059669] dark:text-[#34D399]">{core}</span>
        <span className="text-[#71717A]">{trailingComma}</span>
      </>
    );
  }
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(core)) {
    return (
      <>
        {leadingSpace}
        <span className="text-[#D97706] dark:text-[#FBBF24]">{core}</span>
        <span className="text-[#71717A]">{trailingComma}</span>
      </>
    );
  }
  if (core === 'true' || core === 'false' || core === 'null') {
    return (
      <>
        {leadingSpace}
        <span className="text-[#2563EB] dark:text-[#60A5FA]">{core}</span>
        <span className="text-[#71717A]">{trailingComma}</span>
      </>
    );
  }
  return <span className="text-[#52525B] dark:text-[#D4D4D8]">{raw}</span>;
}

export function JsonViewer({
  data,
  title,
  maxHeightClass = 'max-h-96',
}: {
  data: unknown;
  title?: string;
  maxHeightClass?: string;
}) {
  const formatted = useMemo(() => {
    if (typeof data === 'string') {
      try {
        return JSON.stringify(JSON.parse(data), null, 2);
      } catch {
        return data;
      }
    }
    return JSON.stringify(data, null, 2);
  }, [data]);

  const lines = useMemo(() => formatted.split('\n'), [formatted]);

  return (
    <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] overflow-hidden">
      <div className="px-3.5 py-2 border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5] dark:bg-[#101014] flex items-center justify-between gap-3">
        <span className="text-xs font-mono text-[#71717A] dark:text-[#A1A1AA]">
          {title || 'application/json'} · {lines.length} lines
        </span>
        <CopyButton value={formatted} label="Copy JSON" />
      </div>
      <div className={`overflow-auto ${maxHeightClass} p-3 text-xs font-mono leading-relaxed`}>
        {lines.map((line, i) => (
          <div key={i} className="flex gap-3 hover:bg-black/[0.03] dark:hover:bg-white/[0.03] px-1 rounded">
            <span className="w-7 shrink-0 text-right select-none text-[#A1A1AA] dark:text-[#52525B] tabular-nums">
              {i + 1}
            </span>
            <span className="whitespace-pre">{renderHighlightedJsonLine(line)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] p-6 shadow-2xl">
        <h3 id="confirm-modal-title" className="text-base font-semibold text-[#09090B] dark:text-[#FAFAFA]">
          {title}
        </h3>
        <p className="mt-2 text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={danger ? 'danger' : 'primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Processing...' : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function SecretRevealModal({
  open,
  title,
  subtitle,
  secretValue,
  onClose,
}: {
  open: boolean;
  title: string;
  subtitle: string;
  secretValue: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  if (!open) return null;

  const copy = () => {
    void navigator.clipboard.writeText(secretValue);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="secret-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] p-6 shadow-2xl">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" />
          <div>
            <h3 id="secret-modal-title" className="text-base font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              {title}
            </h3>
            <p className="mt-1 text-sm text-[#52525B] dark:text-[#A1A1AA]">{subtitle}</p>
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2.5">
          <code className="text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] break-all select-all">
            {secretValue}
          </code>
          <Button type="button" variant="primary" size="sm" onClick={copy}>
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p className="mt-3 text-xs text-[#D97706] dark:text-[#F59E0B]">
          Store this credential securely now. Zenvoket only hashes or encrypts credentials server-side and will not display this raw value again.
        </p>
        <div className="mt-5 flex justify-end">
          <Button type="button" variant="secondary" onClick={onClose}>
            I have saved it
          </Button>
        </div>
      </div>
    </div>
  );
}

export function SkeletonRows({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className="grid gap-4 py-3.5 px-5 animate-pulse"
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: cols }).map((__, c) => (
            <div key={c} className="h-4 rounded bg-[#E4E4E7] dark:bg-[#1C1C22]" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  icon: Icon,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="py-12 px-6 text-center">
      {Icon && (
        <div className="mx-auto mb-3 w-9 h-9 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5] dark:bg-[#1C1C22] flex items-center justify-center text-[#71717A] dark:text-[#A1A1AA]">
          <Icon className="w-4 h-4" />
        </div>
      )}
      <p className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">{title}</p>
      <p className="mt-1 text-xs sm:text-sm text-[#52525B] dark:text-[#A1A1AA] max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {actionLabel && onAction && (
        <div className="mt-4">
          <Button type="button" variant="primary" size="sm" onClick={onAction}>
            {actionLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

export function ThroughputChart({
  series,
}: {
  series: Array<{ bucket: string; events: number; succeeded: number; failed: number; retrying: number }>;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (series.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-xs sm:text-sm text-[#71717A] dark:text-[#A1A1AA]">
        No delivery time-series data recorded in the selected window yet.
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...series.map((s) => Math.max(s.events, s.succeeded + s.failed + s.retrying))
  );
  const width = 720;
  const height = 220;
  const padLeft = 38;
  const padBottom = 26;
  const padTop = 14;
  const plotW = width - padLeft - 14;
  const plotH = height - padTop - padBottom;
  const barGroupW = Math.max(12, Math.min(42, plotW / series.length));

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center justify-end gap-4 mb-2 text-xs text-[#71717A] dark:text-[#A1A1AA]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#10B981]" /> Succeeded
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#F59E0B]" /> Retrying
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#EF4444]" /> Failed / DLQ
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-56 overflow-visible">
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const y = padTop + plotH * (1 - frac);
          const label = Math.round(maxVal * frac);
          return (
            <g key={frac}>
              <line
                x1={padLeft}
                x2={width - 8}
                y1={y}
                y2={y}
                className="stroke-[#E4E4E7] dark:stroke-[#27272A]"
                strokeDasharray={frac === 0 ? undefined : '3 3'}
              />
              {(frac === 0 || frac === 0.5 || frac === 1) && (
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-[#71717A] dark:fill-[#71717A] text-[10px] font-mono tabular-nums"
                >
                  {label}
                </text>
              )}
            </g>
          );
        })}

        {series.map((item, idx) => {
          const xCenter = padLeft + (idx + 0.5) * (plotW / series.length);
          const barW = Math.max(6, barGroupW * 0.56);
          const succH = (item.succeeded / maxVal) * plotH;
          const retryH = (item.retrying / maxVal) * plotH;
          const failH = (item.failed / maxVal) * plotH;

          const ySucc = padTop + plotH - succH;
          const yRetry = ySucc - retryH;
          const yFail = yRetry - failH;
          const isHovered = hoverIdx === idx;

          return (
            <g
              key={item.bucket}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={xCenter - barGroupW / 2}
                y={padTop}
                width={barGroupW}
                height={plotH}
                className={isHovered ? 'fill-[#8B5CF6]/10' : 'fill-transparent'}
                rx={4}
              />
              <rect
                x={xCenter - barW / 2}
                y={ySucc}
                width={barW}
                height={Math.max(0, succH)}
                rx={2}
                fill="#10B981"
                opacity={hoverIdx !== null && !isHovered ? 0.55 : 0.92}
              />
              {retryH > 0 && (
                <rect
                  x={xCenter - barW / 2}
                  y={yRetry}
                  width={barW}
                  height={retryH}
                  fill="#F59E0B"
                  opacity={hoverIdx !== null && !isHovered ? 0.55 : 0.92}
                />
              )}
              {failH > 0 && (
                <rect
                  x={xCenter - barW / 2}
                  y={yFail}
                  width={barW}
                  height={failH}
                  rx={2}
                  fill="#EF4444"
                  opacity={hoverIdx !== null && !isHovered ? 0.55 : 0.92}
                />
              )}
              {(series.length <= 10 || idx % Math.ceil(series.length / 8) === 0) && (
                <text
                  x={xCenter}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-[#71717A] text-[10px] font-mono"
                >
                  {item.bucket.slice(11, 16) || item.bucket.slice(5, 10)}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hoverIdx !== null && series[hoverIdx] ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#101014] px-3 py-2 text-xs font-mono tabular-nums">
          <span className="text-[#52525B] dark:text-[#A1A1AA]">{series[hoverIdx].bucket} UTC</span>
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-[#09090B] dark:text-[#FAFAFA]">Events: {series[hoverIdx].events}</span>
            <span className="text-[#10B981]">Succeeded: {series[hoverIdx].succeeded}</span>
            <span className="text-[#F59E0B]">Retrying: {series[hoverIdx].retrying}</span>
            <span className="text-[#EF4444]">Failed/DLQ: {series[hoverIdx].failed}</span>
          </div>
        </div>
      ) : (
        <div className="mt-2 px-1 text-[11px] text-[#71717A] font-mono">
          Hover over bars to inspect bucket outcomes
        </div>
      )}
    </div>
  );
}

export function EventVolumeChart({
  series,
}: {
  series: Array<{ bucket: string; events: number; succeeded: number; failed: number; retrying: number }>;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (series.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-xs sm:text-sm text-[#71717A] dark:text-[#A1A1AA]">
        No event volume recorded in the selected window yet.
      </div>
    );
  }

  const maxVal = Math.max(1, ...series.map((s) => s.events));
  const width = 720;
  const height = 220;
  const padLeft = 38;
  const padRight = 14;
  const padBottom = 26;
  const padTop = 16;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const points = series.map((s, idx) => {
    const x =
      series.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (series.length - 1)) * plotW;
    const y = padTop + plotH - (s.events / maxVal) * plotH;
    return { x, y, ...s };
  });

  const linePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-56 overflow-visible">
        <defs>
          <linearGradient id="hr-event-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.0" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((frac) => {
          const y = padTop + plotH * (1 - frac);
          const label = Math.round(maxVal * frac);
          return (
            <g key={frac}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                className="stroke-[#E4E4E7] dark:stroke-[#27272A]"
                strokeDasharray={frac === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-[#71717A] text-[10px] font-mono tabular-nums"
              >
                {label}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#hr-event-area)" />}
        {points.length > 1 && (
          <path d={linePath} fill="none" stroke="#8B5CF6" strokeWidth="2" strokeLinejoin="round" />
        )}

        {points.map((p, idx) => {
          const isHovered = hoverIdx === idx;
          return (
            <g
              key={p.bucket}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              {isHovered && (
                <line
                  x1={p.x}
                  x2={p.x}
                  y1={padTop}
                  y2={padTop + plotH}
                  stroke="#8B5CF6"
                  strokeOpacity="0.4"
                  strokeDasharray="2 2"
                />
              )}
              <circle
                cx={p.x}
                cy={p.y}
                r={isHovered ? 5 : 3}
                fill="#8B5CF6"
                stroke="#09090B"
                strokeWidth="1.5"
              />
              <rect
                x={p.x - 14}
                y={padTop}
                width={28}
                height={plotH}
                fill="transparent"
              />
              {(series.length <= 10 || idx % Math.ceil(series.length / 8) === 0) && (
                <text
                  x={p.x}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-[#71717A] text-[10px] font-mono"
                >
                  {p.bucket.slice(11, 16) || p.bucket.slice(5, 10)}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hoverIdx !== null && points[hoverIdx] ? (
        <div className="mt-2 flex items-center justify-between gap-4 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#101014] px-3 py-2 text-xs font-mono tabular-nums">
          <span className="text-[#52525B] dark:text-[#A1A1AA]">{points[hoverIdx].bucket} UTC</span>
          <span className="text-[#8B5CF6] font-semibold">Ingested Events: {points[hoverIdx].events}</span>
        </div>
      ) : (
        <div className="mt-2 px-1 text-[11px] text-[#71717A] font-mono">
          Hover over points to inspect ingested event volume
        </div>
      )}
    </div>
  );
}
