import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from 'primereact/button';
import { InputText } from 'primereact/inputtext';
import { Password } from 'primereact/password';
import { ErrorNote, Field, useForm } from '../../components/ui.jsx';
import { api, errorMessage } from '../../lib/api.js';
import AuthLayout from './AuthLayout.jsx';

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState({ busy: false, done: false, error: null });
  const submit = async (e) => {
    e.preventDefault();
    setState({ busy: true, done: false, error: null });
    try {
      await api.post('/auth/forgot-password', { email });
      setState({ busy: false, done: true, error: null });
    } catch (error) {
      setState({ busy: false, done: false, error: errorMessage(error) });
    }
  };
  return (
    <AuthLayout title="Recuperar contraseña" subtitle="Te enviaremos un enlace para crear una nueva." footer={<Link className="font-semibold text-teal-ink hover:underline" to="/ingresar">Volver a iniciar sesión</Link>}>
      {state.done ? (
        <p className="rounded-xl bg-ok/10 p-4 text-sm text-teal-ink">Si el correo existe, te enviamos un enlace. Revisa también la carpeta de spam.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <ErrorNote error={state.error} />
          <Field label="Correo"><InputText className="w-full" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
          <Button type="submit" label="Enviar enlace" className="w-full" loading={state.busy} />
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [f, set] = useForm({ password: '', confirm: '' });
  const [state, setState] = useState({ busy: false, error: null });
  const submit = async (e) => {
    e.preventDefault();
    if (f.password !== f.confirm) return setState({ busy: false, error: 'Las contraseñas no coinciden.' });
    setState({ busy: true, error: null });
    try {
      await api.post('/auth/reset-password', { token: params.get('token'), password: f.password });
      navigate('/ingresar', { replace: true });
    } catch (error) {
      setState({ busy: false, error: errorMessage(error) });
    }
    return undefined;
  };
  return (
    <AuthLayout title="Nueva contraseña">
      <form onSubmit={submit} className="space-y-4">
        <ErrorNote error={state.error} />
        <Field label="Contraseña nueva" hint="Mínimo 8 caracteres."><Password style={{ width: '100%' }} className="w-full" inputClassName="w-full" value={f.password} onChange={set('password')} toggleMask feedback={false} /></Field>
        <Field label="Repite la contraseña"><Password style={{ width: '100%' }} className="w-full" inputClassName="w-full" value={f.confirm} onChange={set('confirm')} toggleMask feedback={false} /></Field>
        <Button type="submit" label="Guardar" className="w-full" loading={state.busy} />
      </form>
    </AuthLayout>
  );
}

export function VerifyEmail() {
  const [params] = useSearchParams();
  const [state, setState] = useState({ busy: true, error: null });
  useEffect(() => {
    api.post('/auth/verify-email', { token: params.get('token') }).then(() => setState({ busy: false, error: null })).catch((e) => setState({ busy: false, error: errorMessage(e) }));
  }, [params]);
  return (
    <AuthLayout title="Verificación de correo">
      {state.busy ? <p className="text-sm text-muted">Verificando…</p> : state.error ? <ErrorNote error={state.error} /> : <p className="rounded-xl bg-ok/10 p-4 text-sm text-teal-ink">¡Listo! Tu correo quedó verificado.</p>}
      <Link to="/" className="mt-5 inline-block text-sm font-semibold text-teal-ink hover:underline">Ir al panel</Link>
    </AuthLayout>
  );
}
