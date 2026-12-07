// Piezas de interfaz del panel, con los tokens del sistema visual (canvas / card / ink / muted / teal-ink…).
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/api.js';

export const cx = (...c) => c.filter(Boolean).join(' ');

export const PageHeader = ({ title, subtitle, actions, tour }) => (
  <header className="mb-6 flex flex-wrap items-end justify-between gap-3" data-tour={tour}>
    <div>
      <h1 className="font-display text-2xl text-ink">{title}</h1>
      {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
    </div>
    {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
  </header>
);

export const Card = ({ title, subtitle, actions, children, className, pad = true, ...rest }) => (
  <section className={cx('rounded-2xl border border-line bg-card shadow-sm', className)} {...rest}>
    {title || actions ? (
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
        <div>
          <h2 className="font-display text-base text-ink">{title}</h2>
          {subtitle ? <p className="text-xs text-muted">{subtitle}</p> : null}
        </div>
        {actions}
      </div>
    ) : null}
    <div className={pad ? 'p-5' : ''}>{children}</div>
  </section>
);

export const Field = ({ label, hint, error, children, className }) => (
  <label className={cx('block text-sm', className)}>
    <span className="mb-1 block font-medium text-ink">{label}</span>
    {children}
    {hint && !error ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    {error ? <span className="mt-1 block text-xs text-danger">{error}</span> : null}
  </label>
);

export const Stat = ({ label, value, hint, tone }) => (
  <div className="rounded-2xl border border-line bg-card p-4 shadow-sm">
    <p className="text-xs font-medium text-muted">{label}</p>
    <p className={cx('mt-1 font-display text-2xl', tone === 'warn' ? 'text-pink-ink' : 'text-ink')}>{value}</p>
    {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
  </div>
);

export const Empty = ({ icon = 'pi-inbox', title, children }) => (
  <div className="flex flex-col items-center gap-2 py-10 text-center">
    <span className={cx('pi', icon, 'text-3xl text-muted')} />
    <p className="font-medium text-ink">{title}</p>
    {children ? <p className="max-w-sm text-sm text-muted">{children}</p> : null}
  </div>
);

const TONES = {
  ok: 'bg-ok/15 text-teal-ink',
  warn: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  bad: 'bg-danger/15 text-danger',
  info: 'bg-principal/15 text-teal-ink',
  mute: 'bg-ink/10 text-muted',
};
export const Pill = ({ tone = 'mute', children }) => <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', TONES[tone])}>{children}</span>;

export const ORDER_STATUS = { draft: ['Borrador', 'mute'], pending: ['Recibido', 'info'], confirmed: ['Confirmado', 'info'], preparing: ['Preparando', 'warn'], ready: ['Listo', 'ok'], out_for_delivery: ['En camino', 'warn'], completed: ['Completado', 'ok'], cancelled: ['Cancelado', 'bad'] };
export const PAY_STATUS = { unpaid: ['Sin pagar', 'bad'], pending_verification: ['Por verificar', 'warn'], partial: ['Parcial', 'warn'], paid: ['Pagado', 'ok'], refunded: ['Reembolsado', 'mute'], partially_refunded: ['Reemb. parcial', 'mute'] };
export const CHANNEL = { online_store: 'Tienda online', pos: 'Punto de venta', whatsapp: 'WhatsApp', table: 'Mesa', b2b: 'B2B', marketplace: 'Marketplace', api: 'API' };

export const StatusPill = ({ map, value }) => {
  const [label, tone] = map[value] ?? [value, 'mute'];
  return <Pill tone={tone}>{label}</Pill>;
};

export const money = (v, currency = 'USD') => {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
  if (currency === 'VES') return `Bs. ${new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))}`;
  return `${currency === 'EUR' ? '€' : '$'}${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))}`;
};
export const dateTime = (v) => (v ? new Date(v).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const dateOnly = (v) => (v ? new Date(v).toLocaleDateString('es-VE', { dateStyle: 'medium' }) : '—');

/** Estado de formulario: [valores, set('campo') → onChange, setValues]. */
export const useForm = (initial) => {
  const [values, setValues] = useState(initial);
  const set = useCallback((key) => (eventOrValue) => {
    const v = eventOrValue?.target ? (eventOrValue.target.type === 'checkbox' ? eventOrValue.target.checked : eventOrValue.target.value) : eventOrValue?.value ?? eventOrValue;
    setValues((cur) => ({ ...cur, [key]: v }));
  }, []);
  return [values, set, setValues];
};

/** Carga asíncrona con estado: { data, loading, error, reload, setData }. Cancela respuestas viejas. */
export const useAsync = (loader, deps = []) => {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const token = useRef(0);
  const run = useCallback(async () => {
    const mine = ++token.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await loader();
      if (mine === token.current) setState({ data, loading: false, error: null });
    } catch (error) {
      if (mine === token.current) setState((s) => ({ data: s.data, loading: false, error: errorMessage(error) }));
    }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    run();
  }, [run]);
  return { ...state, reload: run, setData: (updater) => setState((s) => ({ ...s, data: typeof updater === 'function' ? updater(s.data) : updater })) };
};

export const ErrorNote = ({ error, onRetry }) =>
  error ? (
    <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
      <span>{error}</span>
      {onRetry ? <button type="button" onClick={onRetry} className="font-semibold underline">Reintentar</button> : null}
    </div>
  ) : null;

export const useDebounced = (value, ms = 350) => {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
};
