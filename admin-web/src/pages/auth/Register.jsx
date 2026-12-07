// Registro en 3 pasos: cuenta → negocio (con enlace verificado en vivo) → plan. Al terminar entra directo al
// recorrido OBLIGATORIO (/bienvenida): hasta completarlo el panel no se abre.
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Button } from 'primereact/button';
import { Checkbox } from 'primereact/checkbox';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { Password } from 'primereact/password';
import { ErrorNote, Field, cx, money, useAsync, useDebounced, useForm } from '../../components/ui.jsx';
import { api, errorMessage } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { BUSINESS_TYPES } from '../../lib/businessTypes.js';
import AuthLayout from './AuthLayout.jsx';

const slugify = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const STEPS = ['Tu cuenta', 'Tu negocio', 'Tu plan'];

export default function Register() {
  const { register, status, me } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [f, set, setF] = useForm({ fullName: '', email: '', password: '', businessName: '', slug: '', slugTouched: false, businessType: 'restaurant', phone: '', planCode: 'tienda_pos', acceptTerms: false });
  const [slugState, setSlugState] = useState({ checking: false, ok: null, message: '' });
  const [state, setState] = useState({ busy: false, error: null });
  const plans = useAsync(() => api.get('/plans'), []);
  const debouncedSlug = useDebounced(f.slug, 400);

  useEffect(() => {
    if (!debouncedSlug) return undefined;
    let cancelled = false;
    setSlugState((s) => ({ ...s, checking: true }));
    api.get(`/auth/slug-available?slug=${encodeURIComponent(debouncedSlug)}`)
      .then((r) => !cancelled && setSlugState({ checking: false, ok: r.ok, message: r.message ?? '' }))
      .catch(() => !cancelled && setSlugState({ checking: false, ok: null, message: '' }));
    return () => { cancelled = true; };
  }, [debouncedSlug]);

  if (status === 'ready' && me) return <Navigate to="/" replace />;

  const onBusiness = (e) => {
    const value = e.target.value;
    setF((cur) => ({ ...cur, businessName: value, slug: cur.slugTouched ? cur.slug : slugify(value) }));
  };
  const canNext = [
    f.fullName.trim().length >= 2 && /^\S+@\S+\.\S{2,}$/.test(f.email) && f.password.length >= 8,
    f.businessName.trim().length >= 2 && f.slug.length >= 3 && slugState.ok === true,
    f.acceptTerms,
  ][step];

  const submit = async () => {
    setState({ busy: true, error: null });
    try {
      await register({ fullName: f.fullName, email: f.email, password: f.password, businessName: f.businessName, slug: f.slug, businessType: f.businessType, phone: f.phone || undefined, planCode: f.planCode, acceptTerms: f.acceptTerms });
      navigate('/bienvenida', { replace: true });
    } catch (error) {
      setState({ busy: false, error: errorMessage(error) });
    }
  };

  const list = plans.data?.plans?.filter((p) => p.code !== 'enterprise') ?? [];
  return (
    <AuthLayout wide title="Crea tu tienda" subtitle="30 días de prueba gratis, sin tarjeta. Tu tienda online, tu punto de venta y tu facturación en un solo lugar." footer={<>¿Ya tienes cuenta? <Link className="font-semibold text-teal-ink hover:underline" to="/ingresar">Inicia sesión</Link></>}>
      <ol className="mb-6 flex items-center gap-2 text-xs font-semibold" aria-label="Progreso del registro">
        {STEPS.map((s, i) => (
          <li key={s} className={cx('flex flex-1 items-center gap-2 rounded-full px-3 py-2', i === step ? 'bg-principal/15 text-teal-ink' : i < step ? 'bg-ok/10 text-teal-ink' : 'bg-ink/5 text-muted')}>
            <span className={cx('flex h-5 w-5 items-center justify-center rounded-full text-[11px]', i <= step ? 'bg-principal text-white' : 'bg-ink/10')}>{i < step ? '✓' : i + 1}</span>
            <span className="hidden sm:inline">{s}</span>
          </li>
        ))}
      </ol>
      <ErrorNote error={state.error} />

      {step === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tu nombre"><InputText className="w-full" value={f.fullName} onChange={set('fullName')} autoComplete="name" autoFocus /></Field>
          <Field label="Correo"><InputText className="w-full" type="email" value={f.email} onChange={set('email')} autoComplete="email" /></Field>
          <Field className="sm:col-span-2" label="Contraseña" hint="Mínimo 8 caracteres."><Password style={{ width: '100%' }} className="w-full" inputClassName="w-full" value={f.password} onChange={set('password')} toggleMask feedback={false} autoComplete="new-password" /></Field>
        </div>
      ) : null}

      {step === 1 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre del negocio"><InputText className="w-full" value={f.businessName} onChange={onBusiness} autoFocus /></Field>
          <Field label="Tipo de negocio"><Dropdown className="w-full" value={f.businessType} options={BUSINESS_TYPES} optionLabel="label" optionValue="code" onChange={set('businessType')} /></Field>
          <Field
            className="sm:col-span-2"
            label="Dirección de tu tienda"
            hint={slugState.checking ? 'Verificando…' : slugState.ok ? `Disponible: ${f.slug}.tudominio.com` : undefined}
            error={slugState.ok === false ? slugState.message : undefined}
          >
            <InputText className="w-full" value={f.slug} onChange={(e) => setF((c) => ({ ...c, slug: slugify(e.target.value), slugTouched: true }))} />
          </Field>
          <Field label="Teléfono (opcional)"><InputText className="w-full" value={f.phone} onChange={set('phone')} inputMode="tel" /></Field>
        </div>
      ) : null}

      {step === 2 ? (
        <div>
          <div className="grid gap-3 sm:grid-cols-3">
            {list.map((p) => {
              const monthly = p.prices.find((x) => x.intervalMonths === 1);
              const yearly = p.prices.find((x) => x.intervalMonths === 12);
              const active = f.planCode === p.code;
              return (
                <button type="button" key={p.id} onClick={() => setF((c) => ({ ...c, planCode: p.code }))} className={cx('rounded-2xl border p-4 text-left transition', active ? 'border-principal bg-principal/10 ring-2 ring-principal/30' : 'border-line hover:border-principal/50')}>
                  <p className="font-display text-base">{p.name}</p>
                  <p className="mt-1 min-h-10 text-xs text-muted">{p.description}</p>
                  {monthly ? <p className="mt-3 font-display text-xl">{money(monthly.amountPerMonthUsd)}<span className="text-xs font-normal text-muted"> /mes</span></p> : null}
                  {yearly ? <p className="text-xs text-teal-ink">{money(yearly.amountPerMonthUsd)} /mes pagando el año</p> : null}
                  <ul className="mt-3 space-y-1 text-xs text-muted">
                    <li>{p.features.pos ? '✓ Punto de venta' : '✕ Sin punto de venta'}</li>
                    <li>✓ {p.features.max_locations ?? 'Sedes ilimitadas'} sede(s) · {p.features.staff ?? '∞'} usuarios</li>
                    {p.features.custom_domain ? <li>✓ Dominio propio</li> : null}
                  </ul>
                </button>
              );
            })}
          </div>
          <p className="mt-4 text-xs text-muted">Empiezas con 30 días de prueba gratis; puedes cambiar de plan cuando quieras.</p>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <Checkbox inputId="terms" checked={f.acceptTerms} onChange={(e) => setF((c) => ({ ...c, acceptTerms: e.checked }))} />
            <span>Acepto los términos y condiciones y la política de privacidad.</span>
          </label>
        </div>
      ) : null}

      <div className="mt-8 flex items-center justify-between">
        <Button type="button" label="Atrás" text severity="secondary" disabled={step === 0 || state.busy} onClick={() => setStep((s) => s - 1)} />
        {step < 2 ? <Button type="button" label="Continuar" disabled={!canNext} onClick={() => setStep((s) => s + 1)} /> : <Button type="button" label="Crear mi tienda" disabled={!canNext} loading={state.busy} onClick={submit} />}
      </div>
    </AuthLayout>
  );
}

