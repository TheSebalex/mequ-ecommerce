import { useCallback, useEffect, useState } from 'react';
import { api, config, loadBootstrap, queue, session, syncQueue } from './lib.js';
import Login from './components/Login.jsx';
import Shift from './components/Shift.jsx';
import Sale from './components/Sale.jsx';

// Pantallas: login → turno de caja → venta. El catálogo se guarda localmente: sin conexión se sigue vendiendo y
// las ventas esperan en la cola (se envían solas al volver la red; cada una lleva un clientRef idempotente).
export default function App() {
  const [token, setToken] = useState(session.token);
  const [catalog, setCatalog] = useState(session.catalog);
  const [shift, setShift] = useState(session.shift);
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const [error, setError] = useState(null);

  const refreshPending = useCallback(async () => setPending(await queue.size()), []);

  const sync = useCallback(async () => {
    if (!session.token) return;
    const res = await syncQueue();
    await refreshPending();
    return res;
  }, [refreshPending]);

  useEffect(() => {
    refreshPending();
    const on = () => { setOnline(true); sync(); };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    const t = setInterval(() => { if (navigator.onLine) sync(); }, 30_000);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); clearInterval(t); };
  }, [sync, refreshPending]);

  const logout = () => { session.clear(); setToken(null); setCatalog(null); setShift(null); };

  const refreshCatalog = useCallback(async () => {
    try {
      const data = await loadBootstrap(shift?.locationId);
      setCatalog(data);
      setError(null);
    } catch (e) {
      if (e.status === 401) logout();
      else setError(e.isNetwork ? 'Sin conexión: usando el catálogo guardado.' : e.message);
    }
  }, [shift?.locationId]);

  useEffect(() => { if (token) refreshCatalog(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!token) return <Login onLoggedIn={() => { setToken(session.token); }} />;
  if (!catalog) return <div className="flex h-full items-center justify-center text-sm text-black/60">{error ?? 'Cargando catálogo…'}</div>;
  if (!shift) {
    return <Shift catalog={catalog} onOpen={(s) => { session.shift = s; setShift(s); }} onLogout={logout} />;
  }
  return (
    <Sale
      catalog={catalog}
      shift={shift}
      online={online}
      pending={pending}
      notice={error}
      onSync={sync}
      onQueued={refreshPending}
      onRefreshCatalog={refreshCatalog}
      onClosed={() => { session.shift = null; setShift(null); }}
      onLogout={logout}
    />
  );
}

export { api, config };
