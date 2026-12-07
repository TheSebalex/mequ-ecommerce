import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Button } from 'primereact/button';
import { InputText } from 'primereact/inputtext';
import { Password } from 'primereact/password';
import { Field, ErrorNote, useForm } from '../../components/ui.jsx';
import { errorMessage } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import AuthLayout from './AuthLayout.jsx';

export default function Login() {
  const { login, status, me } = useAuth();
  const navigate = useNavigate();
  const [f, set] = useForm({ identifier: '', password: '' });
  const [state, setState] = useState({ busy: false, error: null });
  if (status === 'ready' && me) return <Navigate to="/" replace />;

  const submit = async (e) => {
    e.preventDefault();
    setState({ busy: true, error: null });
    try {
      await login(f.identifier, f.password);
      navigate('/', { replace: true });
    } catch (error) {
      setState({ busy: false, error: errorMessage(error) });
    }
  };

  return (
    <AuthLayout title="Inicia sesión" subtitle="Accede al panel de tu negocio." footer={<>¿Aún no tienes cuenta? <Link className="font-semibold text-teal-ink hover:underline" to="/registro">Crea tu tienda gratis</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorNote error={state.error} />
        <Field label="Correo o usuario"><InputText className="w-full" value={f.identifier} onChange={set('identifier')} autoComplete="username" required autoFocus /></Field>
        <Field label="Contraseña"><Password style={{ width: '100%' }} className="w-full" inputClassName="w-full" value={f.password} onChange={set('password')} feedback={false} toggleMask autoComplete="current-password" required /></Field>
        <Button type="submit" label="Entrar" className="w-full" loading={state.busy} />
        <p className="text-center text-sm"><Link className="text-muted hover:text-ink hover:underline" to="/recuperar">Olvidé mi contraseña</Link></p>
      </form>
    </AuthLayout>
  );
}
