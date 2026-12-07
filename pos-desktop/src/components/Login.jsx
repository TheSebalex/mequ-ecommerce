import { useState } from 'react';
import { api, config, session } from '../lib.js';

export default function Login({ onLoggedIn }) {
  const [f, setF] = useState({ server: config.server, identifier: '', password: '' });
  const [state, setState] = useState({ busy: false, error: null });
  const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setState({ busy: true, error: null });
    try {
      config.server = f.server;
      const res = await api().post('/v2/auth/login', { identifier: f.identifier, password: f.password });
      session.token = res.token;
      const me = await api().get('/v2/auth/me');
      if (!me.onboarding.completed) throw new Error('Termina la configuración del negocio en el panel web antes de usar la caja.');
      if (!me.subscription.features?.pos) throw new Error('Tu plan no incluye punto de venta.');
      onLoggedIn(me);
    } catch (error) {
      session.token = null;
      setState({ busy: false, error: error.isNetwork ? 'No se pudo conectar con el servidor. Revisa la dirección.' : error.message });
    }
  };

  return (
    <div className="flex h-full items-center justify-center bg-gradient-to-br from-principal/15 to-canvas p-6">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-3xl border border-line bg-white p-8 shadow-lg">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-principal text-2xl text-white">🧾</div>
          <h1 className="font-display text-2xl">Comercio POS</h1>
          <p className="text-sm text-black/60">Inicia sesión en tu caja</p>
        </div>
        {state.error ? <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p> : null}
        <label className="block text-sm font-medium">Servidor<input className="field mt-1" value={f.server} onChange={set('server')} required /></label>
        <label className="block text-sm font-medium">Usuario o correo<input className="field mt-1" value={f.identifier} onChange={set('identifier')} autoFocus required /></label>
        <label className="block text-sm font-medium">Contraseña<input className="field mt-1" type="password" value={f.password} onChange={set('password')} required /></label>
        <button className="btn btn-primary w-full" disabled={state.busy}>{state.busy ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </div>
  );
}
