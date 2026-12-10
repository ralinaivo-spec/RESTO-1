// Petits composants d'interface réutilisés partout.
import React, { useEffect, useId, useState, useSyncExternalStore, type ReactNode, type InputHTMLAttributes } from 'react';
import { Icon } from './icons';

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {error ? <div className="field-error" role="alert">{error}</div> : hint ? <div className="field-hint">{hint}</div> : null}
    </div>
  );
}

export function TextInput({ label, hint, error, ...rest }: { label: string; hint?: ReactNode; error?: string | null } & InputHTMLAttributes<HTMLInputElement>) {
  return <Field label={label} hint={hint} error={error}>{(id) => <input id={id} className="input" {...rest} />}</Field>;
}

export function PasswordInput({ label, hint, error, ...rest }: { label: string; hint?: ReactNode; error?: string | null } & InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <Field label={label} hint={hint} error={error}>
      {(id) => (
        <div className="input-wrap">
          <input id={id} className="input" type={show ? 'text' : 'password'} autoCapitalize="off" autoCorrect="off" spellCheck={false} {...rest} />
          <button type="button" className="input-eye" onClick={() => setShow(!show)} aria-label={show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}>
            <Icon name={show ? 'eyeOff' : 'eye'} />
          </button>
        </div>
      )}
    </Field>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; icon?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={18} />} {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="toggle-row">
      <div>
        <label htmlFor={id} className="toggle-label">{label}</label>
        {hint && <div className="field-hint">{hint}</div>}
      </div>
      <input id={id} type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </div>
  );
}

export function Card({ title, icon, children, actions }: { title?: string; icon?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card">
      {title && <h2 className="card-title">{icon && <Icon name={icon} />} {title}</h2>}
      {children}
      {actions && <div className="card-actions">{actions}</div>}
    </section>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'ok' | 'error'; children: ReactNode }) {
  const icon = kind === 'ok' ? 'check' : kind === 'info' ? 'info' : 'alert';
  return <div className={`notice notice-${kind}`} role={kind === 'error' ? 'alert' : 'status'}><Icon name={icon} /><div>{children}</div></div>;
}

// ---------- Messages éphémères (« Enregistré ») ----------
let toasts: { id: number; text: string; kind: 'ok' | 'error' }[] = [];
const subs = new Set<() => void>();
let seq = 0;
export function toast(text: string, kind: 'ok' | 'error' = 'ok') {
  const id = ++seq;
  toasts = [...toasts, { id, text, kind }];
  subs.forEach((f) => f());
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); subs.forEach((f) => f()); }, kind === 'error' ? 6000 : 2800);
}
export function Toasts() {
  const list = useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => toasts);
  return <div className="toasts" aria-live="polite">{list.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}><Icon name={t.kind === 'ok' ? 'check' : 'alert'} /> {t.text}</div>)}</div>;
}

/** Bouton qui affiche « … » pendant une action asynchrone et un message d'erreur si elle échoue. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e: any) { setError(e?.message ?? String(e)); } finally { setBusy(false); }
  };
  return { busy, error, setError, run };
}

export function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const a = () => setOn(true), b = () => setOn(false);
    window.addEventListener('online', a); window.addEventListener('offline', b);
    return () => { window.removeEventListener('online', a); window.removeEventListener('offline', b); };
  }, []);
  return on;
}

/** Fenêtre par-dessus la page (formulaire, détail). Se ferme avec Échap ou le bouton ×. */
export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    document.body.classList.add('noscroll');
    return () => { window.removeEventListener('keydown', k); document.body.classList.remove('noscroll'); };
  }, [onClose]);
  return (
    <div className="sheet-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`sheet ${wide ? 'sheet-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="sheet-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Fermer"><Icon name="close" /></button></header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function Select({ label, hint, error, options, ...rest }: { label: string; hint?: ReactNode; error?: string | null; options: { value: string; label: string; disabled?: boolean }[] } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <Field label={label} hint={hint} error={error}>{(id) => <select id={id} className="input" {...rest}>{options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}</select>}</Field>;
}

export function Badge({ kind = 'muted', children }: { kind?: 'ok' | 'warn' | 'err' | 'muted' | 'brand'; children: ReactNode }) {
  return <span className={`badge badge-${kind}`}>{children}</span>;
}

/** Téléchargement d'un fichier créé dans le navigateur. */
export function download(content: Blob | string, filename: string, type = 'text/csv;charset=utf-8') {
  const blob = typeof content === 'string' ? new Blob([content], { type }) : content;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
