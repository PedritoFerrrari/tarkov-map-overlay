import type { ReactNode } from "react";

export function Switch({
  checked,
  onChange,
  label,
  hint,
  danger = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`field field--switch ${danger ? "is-danger" : ""}`}
      onClick={() => onChange(!checked)}
      title={hint}
    >
      <span className="field-label">
        {label}
        {hint && <span className="field-hint">{hint}</span>}
      </span>
      <span className="switch" data-on={checked}>
        <span className="switch-thumb" />
      </span>
    </button>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  title?: string;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  full = false,
}: {
  value: T;
  options: SegmentOption<T>[];
  onChange: (next: T) => void;
  ariaLabel: string;
  full?: boolean;
}) {
  return (
    <div className={`segmented ${full ? "segmented--full" : ""}`} role="radiogroup" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? "is-active" : ""}
          onClick={() => onChange(o.value)}
          title={o.title}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="section">
      <h3 className="section-title">{title}</h3>
      {children}
    </section>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {children}
    </div>
  );
}

export function IconButton({
  label,
  onClick,
  active = false,
  children,
  className = "",
  badge,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  children: ReactNode;
  className?: string;
  badge?: number;
}) {
  return (
    <button
      type="button"
      className={`icon-btn ${active ? "is-active" : ""} ${className}`}
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
    >
      {children}
      {badge !== undefined && badge > 0 && <span className="icon-btn-badge">{badge}</span>}
    </button>
  );
}

export function StatusDot({ tone }: { tone: "ok" | "warn" | "off" | "busy" }) {
  return <span className={`status-dot status-dot--${tone}`} aria-hidden="true" />;
}
