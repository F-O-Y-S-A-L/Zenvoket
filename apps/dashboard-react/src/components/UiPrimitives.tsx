import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Info,
  MoreHorizontal,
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

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '—';
  const diffSec = Math.round((Date.now() - ms) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 5) return 'Just now';
  if (abs < 60) return diffSec >= 0 ? `${abs}s ago` : `in ${abs}s`;
  const mins = Math.floor(abs / 60);
  if (mins < 60) return diffSec >= 0 ? `${mins}m ago` : `in ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return diffSec >= 0 ? `${hours}h ago` : `in ${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return diffSec >= 0 ? `${days}d ago` : `in ${days}d`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatFullTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return String(iso);
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function truncateId(id: string | null | undefined, head = 10, tail = 4): string {
  if (!id) return '—';
  if (id.length <= head + tail + 3) return id;
  return `${id.slice(0, head)}…${id.slice(-tail)}`;
}

export function BrandMark({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const dims =
    size === 'sm'
      ? 'w-5 h-5 text-[10px] rounded'
      : size === 'lg'
        ? 'w-8 h-8 text-xs rounded-lg'
        : 'w-6 h-6 text-[11px] rounded-md';
  return (
    <span
      aria-hidden="true"
      className={`${dims} inline-flex items-center justify-center bg-[#09090B] text-white dark:bg-[#FAFAFA] dark:text-[#09090B] font-mono font-semibold tracking-tight shrink-0 select-none`}
    >
      ZV
    </span>
  );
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
          className="pointer-events-auto flex items-start justify-between gap-3 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] px-4 py-3 shadow-lg transition-all duration-150"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {t.kind === 'success' && (
              <CheckCircle2 className="w-4 h-4 text-[#16A34A] dark:text-[#22C55E] shrink-0 mt-0.5" />
            )}
            {t.kind === 'error' && (
              <XCircle className="w-4 h-4 text-[#DC2626] dark:text-[#EF4444] shrink-0 mt-0.5" />
            )}
            {t.kind === 'info' && (
              <Info className="w-4 h-4 text-[#71717A] dark:text-[#A1A1AA] shrink-0 mt-0.5" />
            )}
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
            className="text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] shrink-0 p-0.5 rounded transition-colors cursor-pointer"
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
      'bg-[#09090B] text-white hover:bg-[#27272A] dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-[#E4E4E7] border border-transparent',
    secondary:
      'bg-white dark:bg-[#111114] text-[#09090B] dark:text-[#FAFAFA] border border-[#E4E4E7] dark:border-[#27272A] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B]',
    ghost:
      'bg-transparent text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] border border-transparent',
    danger:
      'bg-[#DC2626] text-white hover:bg-[#B91C1C] dark:bg-[#DC2626] dark:hover:bg-[#EF4444] border border-transparent',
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
      className={`rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] ${className}`}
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
      className={`px-5 py-3.5 border-b border-[#E4E4E7] dark:border-[#27272A] flex flex-wrap items-center justify-between gap-3 ${className}`}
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
          <div className="text-xs sm:text-sm text-[#71717A] dark:text-[#A1A1AA] mt-1 max-w-2xl">
            {description}
          </div>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export const inputBaseClass =
  'w-full rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#09090B] px-3 py-2 text-sm text-[#09090B] dark:text-[#FAFAFA] placeholder:text-[#71717A] transition-colors duration-150 focus:outline-none focus:border-[#52525B] dark:focus:border-[#71717A] disabled:opacity-50';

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

export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">{label}</p>
        {description && (
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5 leading-relaxed">
            {description}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          checked
            ? 'bg-[#09090B] dark:bg-[#FAFAFA]'
            : 'bg-[#E4E4E7] dark:bg-[#27272A]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white dark:bg-[#09090B] transition-transform duration-150 ${
            checked ? 'translate-x-4.5' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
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
      className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#F4F4F5] dark:bg-[#18181B] border border-[#E4E4E7] dark:border-[#27272A]"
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
                ? 'bg-white dark:bg-[#09090B] text-[#09090B] dark:text-[#FAFAFA]'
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
  let dotColor = 'bg-[#71717A]';
  let textColor = 'text-[#52525B] dark:text-[#A1A1AA]';
  let label = status.replace(/_/g, ' ');
  let capitalize = true;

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
    dotColor = 'bg-[#16A34A] dark:bg-[#22C55E]';
    textColor = 'text-[#09090B] dark:text-[#E4E4E7]';
  } else if (
    norm === 'retrying' ||
    norm === 'replaying' ||
    norm === 'half-open' ||
    norm === 'partial_failure' ||
    norm === 'warning'
  ) {
    dotColor = 'bg-[#D97706] dark:bg-[#F59E0B]';
    textColor = 'text-[#B45309] dark:text-[#FBBF24]';
  } else if (norm === 'queued' || norm === 'processing' || norm === 'info') {
    dotColor = 'bg-[#52525B] dark:bg-[#A1A1AA]';
    textColor = 'text-[#52525B] dark:text-[#A1A1AA]';
  } else if (
    norm === 'dlq' ||
    norm === 'in_dlq' ||
    norm === 're_failed' ||
    norm === 'failed' ||
    norm === 'open' ||
    norm === 'revoked' ||
    norm === 'critical'
  ) {
    dotColor = 'bg-[#DC2626] dark:bg-[#EF4444]';
    textColor = 'text-[#DC2626] dark:text-[#F87171]';
    if (norm === 'dlq') {
      label = 'DLQ';
      capitalize = false;
    } else if (norm === 'in_dlq') {
      label = 'In DLQ';
      capitalize = false;
    } else if (norm === 're_failed') {
      label = 'Re-Failed';
      capitalize = false;
    }
  } else if (norm === 'cancelled' || norm === 'disabled') {
    dotColor = 'bg-[#A1A1AA] dark:bg-[#52525B]';
    textColor = 'text-[#71717A] dark:text-[#71717A]';
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${textColor}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
      <span className={capitalize ? 'capitalize' : ''}>{label}</span>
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

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${className}`}
    >
      {copied ? (
        <Check className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#22C55E]" />
      ) : (
        <Copy className="w-3.5 h-3.5" />
      )}
      {copied ? 'Copied' : label}
    </button>
  );
}

export interface ActionMenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export function ActionMenu({
  items,
  label = 'More actions',
}: {
  items: ActionMenuItem[];
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div className="relative inline-block text-left" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center justify-center w-7 h-7 rounded-md text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] transition-colors cursor-pointer"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-1 w-44 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] shadow-lg py-1 z-30"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
              className={`w-full text-left px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none ${
                item.danger
                  ? 'text-[#DC2626] dark:text-[#F87171] hover:bg-[#FEE2E2]/60 dark:hover:bg-[#DC2626]/10'
                  : 'text-[#09090B] dark:text-[#E4E4E7] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function renderHighlightedJsonLine(line: string): React.ReactNode {
  const keyMatch = line.match(/^(\s*)"([^"]+)"(\s*:\s*)(.*)$/);
  if (keyMatch) {
    const [, indent, key, colon, rest] = keyMatch;
    return (
      <>
        <span>{indent}</span>
        <span className="text-[#09090B] dark:text-[#FAFAFA] font-medium">"{key}"</span>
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
        <span className="text-[#52525B] dark:text-[#A1A1AA]">{core}</span>
        <span className="text-[#71717A]">{trailingComma}</span>
      </>
    );
  }
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(core) || core === 'true' || core === 'false') {
    return (
      <>
        {leadingSpace}
        <span className="text-[#09090B] dark:text-[#D4D4D8]">{core}</span>
        <span className="text-[#71717A]">{trailingComma}</span>
      </>
    );
  }
  if (core === 'null') {
    return (
      <>
        {leadingSpace}
        <span className="text-[#A1A1AA] dark:text-[#52525B]">{core}</span>
        <span className="text-[#71717A]">{trailingComma}</span>
      </>
    );
  }
  return <span className="text-[#71717A]">{raw}</span>;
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
  const showLineNumbers = lines.length >= 10;

  return (
    <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] overflow-hidden">
      <div className="px-3.5 py-2 border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5]/70 dark:bg-[#111114] flex items-center justify-between gap-3">
        <span className="text-xs font-mono text-[#71717A] dark:text-[#A1A1AA]">
          {title || 'application/json'}
        </span>
        <CopyButton value={formatted} label="Copy" />
      </div>
      <div className={`overflow-auto ${maxHeightClass} p-3 text-xs font-mono leading-relaxed`}>
        {lines.map((line, i) => (
          <div key={i} className="flex gap-3 px-1">
            {showLineNumbers && (
              <span className="w-6 shrink-0 text-right select-none text-[#A1A1AA] dark:text-[#52525B] tabular-nums">
                {i + 1}
              </span>
            )}
            <span className="whitespace-pre">{renderHighlightedJsonLine(line)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Modal({
  open,
  title,
  description,
  maxWidthClass = 'max-w-lg',
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  maxWidthClass?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} max-h-[90vh] overflow-y-auto rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] shadow-lg`}
      >
        <div className="px-6 py-4 border-b border-[#E4E4E7] dark:border-[#27272A] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-[#09090B] dark:text-[#FAFAFA]">{title}</h3>
            {description && (
              <p className="mt-1 text-xs text-[#71717A] dark:text-[#A1A1AA] leading-relaxed">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1 rounded-md text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6">{children}</div>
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
  useEffect(() => {
    if (!open || busy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      onMouseDown={(e) => {
        if (!busy && e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] p-6 shadow-lg">
        <h3 id="confirm-modal-title" className="text-base font-semibold text-[#09090B] dark:text-[#FAFAFA]">
          {title}
        </h3>
        <p className="mt-2 text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-2.5">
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

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const copy = () => {
    void navigator.clipboard.writeText(secretValue);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="secret-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] p-6 shadow-lg">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-[#D97706] dark:text-[#F59E0B] shrink-0 mt-0.5" />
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
        <p className="mt-3 text-xs text-[#B45309] dark:text-[#FBBF24]">
          Save this credential now. It is stored securely and cannot be viewed again.
        </p>
        <div className="mt-5 flex justify-end">
          <Button type="button" variant="secondary" onClick={onClose}>
            Done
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
            <div key={c} className="h-3.5 rounded bg-[#E4E4E7] dark:bg-[#18181B]" />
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
        <div className="mx-auto mb-3 w-9 h-9 rounded-lg bg-[#F4F4F5] dark:bg-[#18181B] flex items-center justify-center text-[#71717A] dark:text-[#A1A1AA]">
          <Icon className="w-4 h-4" />
        </div>
      )}
      <p className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">{title}</p>
      <p className="mt-1 text-xs text-[#71717A] dark:text-[#A1A1AA] max-w-md mx-auto leading-relaxed">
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
      <div className="h-52 flex items-center justify-center text-xs text-[#71717A] dark:text-[#A1A1AA]">
        No delivery data in this time window.
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...series.map((s) => Math.max(s.events, s.succeeded + s.failed + s.retrying))
  );
  const width = 720;
  const height = 210;
  const padLeft = 36;
  const padBottom = 24;
  const padTop = 12;
  const plotW = width - padLeft - 12;
  const plotH = height - padTop - padBottom;
  const barGroupW = Math.max(12, Math.min(40, plotW / series.length));

  const activeItem = hoverIdx !== null ? series[hoverIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 min-h-[20px] text-xs text-[#71717A] dark:text-[#A1A1AA]">
        <div className="font-mono tabular-nums text-[11px]">
          {activeItem ? (
            <span className="text-[#09090B] dark:text-[#FAFAFA]">
              {activeItem.bucket} UTC · {activeItem.succeeded} ok · {activeItem.retrying} retry · {activeItem.failed} fail
            </span>
          ) : (
            <span>&nbsp;</span>
          )}
        </div>
        <div className="flex items-center gap-3.5 text-[11px]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-xs bg-[#16A34A] dark:bg-[#22C55E]" /> Succeeded
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-xs bg-[#D97706] dark:bg-[#F59E0B]" /> Retrying
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-xs bg-[#DC2626] dark:bg-[#EF4444]" /> Failed
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-52 overflow-visible">
        {[0, 0.5, 1].map((frac) => {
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

        {series.map((item, idx) => {
          const xCenter = padLeft + (idx + 0.5) * (plotW / series.length);
          const barW = Math.max(6, barGroupW * 0.5);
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
                className={isHovered ? 'fill-[#09090B]/[0.04] dark:fill-white/[0.04]' : 'fill-transparent'}
                rx={4}
              />
              <rect
                x={xCenter - barW / 2}
                y={ySucc}
                width={barW}
                height={Math.max(0, succH)}
                rx={1.5}
                className="fill-[#16A34A] dark:fill-[#22C55E]"
                opacity={hoverIdx !== null && !isHovered ? 0.45 : 0.88}
              />
              {retryH > 0 && (
                <rect
                  x={xCenter - barW / 2}
                  y={yRetry}
                  width={barW}
                  height={retryH}
                  className="fill-[#D97706] dark:fill-[#F59E0B]"
                  opacity={hoverIdx !== null && !isHovered ? 0.45 : 0.88}
                />
              )}
              {failH > 0 && (
                <rect
                  x={xCenter - barW / 2}
                  y={yFail}
                  width={barW}
                  height={failH}
                  rx={1.5}
                  className="fill-[#DC2626] dark:fill-[#EF4444]"
                  opacity={hoverIdx !== null && !isHovered ? 0.45 : 0.88}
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
      <div className="h-52 flex items-center justify-center text-xs text-[#71717A] dark:text-[#A1A1AA]">
        No event volume in this time window.
      </div>
    );
  }

  const maxVal = Math.max(1, ...series.map((s) => s.events));
  const width = 720;
  const height = 210;
  const padLeft = 36;
  const padRight = 12;
  const padBottom = 24;
  const padTop = 12;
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

  const activePoint = hoverIdx !== null ? points[hoverIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between min-h-[20px] text-[11px] font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
        {activePoint ? (
          <span>
            {activePoint.bucket} UTC · {activePoint.events} events
          </span>
        ) : (
          <span>&nbsp;</span>
        )}
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-52 overflow-visible">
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

        {areaPath && (
          <path d={areaPath} className="fill-[#09090B]/[0.05] dark:fill-white/[0.06]" />
        )}
        {points.length > 1 && (
          <path
            d={linePath}
            fill="none"
            className="stroke-[#09090B] dark:stroke-[#FAFAFA]"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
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
                  className="stroke-[#A1A1AA] dark:stroke-[#52525B]"
                  strokeDasharray="2 2"
                />
              )}
              <circle
                cx={p.x}
                cy={p.y}
                r={isHovered ? 4 : 2.5}
                className="fill-[#09090B] dark:fill-[#FAFAFA] stroke-white dark:stroke-[#111114]"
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
    </div>
  );
}
