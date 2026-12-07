import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { errorMessage } from '../api/client';
import { humanize } from '../lib/format';

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

export function Badge({
  tone = 'neutral',
  children,
  title,
}: {
  tone?: Tone;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  );
}

const STATUS_TONES: Record<string, Tone> = {
  // tickets
  open: 'info',
  pending: 'warning',
  escalated: 'danger',
  resolved: 'success',
  closed: 'neutral',
  // priorities
  low: 'neutral',
  medium: 'info',
  high: 'warning',
  urgent: 'danger',
  // drafts
  generated: 'info',
  edited: 'accent',
  approved: 'success',
  rejected: 'danger',
  sent: 'success',
  // tool actions
  requested: 'info',
  approval_required: 'warning',
  executed: 'success',
  failed: 'danger',
  cancelled: 'neutral',
  // runs
  running: 'info',
  queued: 'info',
  succeeded: 'success',
  completed: 'success',
  blocked: 'danger',
  // policy
  allowed: 'success',
  exception: 'warning',
};

/** Badge whose colour follows the status / priority value. */
export function StatusBadge({
  value,
  title,
}: {
  value: string | null | undefined;
  title?: string;
}) {
  if (!value) return <Badge>—</Badge>;
  return (
    <Badge tone={STATUS_TONES[value] ?? 'neutral'} title={title}>
      {humanize(value)}
    </Badge>
  );
}

export function Card({
  title,
  actions,
  children,
  className = '',
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-header">
          {title && <h2>{title}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  busy?: boolean;
}

export function Button({
  variant = 'secondary',
  busy = false,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button className={`btn btn-${variant}`} disabled={disabled || busy} aria-busy={busy} {...rest}>
      {busy && <span className="spinner spinner-inline" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorBanner({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="alert alert-danger" role="alert">
      <span>{errorMessage(error)}</span>
      {onRetry && (
        <Button variant="ghost" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function Alert({
  tone,
  children,
}: {
  tone: 'info' | 'warning' | 'danger' | 'success';
  children: ReactNode;
}) {
  return (
    <div className={`alert alert-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** Collapsible pretty-printed JSON (traces, payloads, results). */
export function JsonView({
  value,
  label,
  open = false,
}: {
  value: unknown;
  label: string;
  open?: boolean;
}) {
  return (
    <details className="json" open={open}>
      <summary>{label}</summary>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}

export function KeyValue({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <dl className="kv">
      {items.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Accessible modal dialog based on the native <dialog> element. */
export function Modal({
  title,
  onClose,
  children,
  footer,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? 'modal-wide' : ''}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="modal-header">
        <h2 id={titleId}>{title}</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <div className="modal-body">{children}</div>
      {footer && <footer className="modal-footer">{footer}</footer>}
    </dialog>
  );
}

export function Check({ value }: { value: boolean | null }) {
  if (value === null)
    return (
      <span className="check check-na" aria-label="not measured">
        –
      </span>
    );
  return value ? (
    <span className="check check-pass" aria-label="pass">
      ✓
    </span>
  ) : (
    <span className="check check-fail" aria-label="fail">
      ✗
    </span>
  );
}
