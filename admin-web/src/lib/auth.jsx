// Sesión del panel. `me` trae todo lo que el panel necesita (comercio, permisos, recorrido y suscripción).
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from './api.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ status: getToken() ? 'loading' : 'anon', me: null });

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setState({ status: 'anon', me: null });
      return null;
    }
    try {
      const me = await api.get('/auth/me');
      setState({ status: 'ready', me });
      return me;
    } catch (error) {
      if (error.status === 401) {
        setToken(null);
        setState({ status: 'anon', me: null });
      } else {
        setState((s) => ({ ...s, status: s.me ? 'ready' : 'error' }));
      }
      return null;
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const out = () => {
      setToken(null);
      setState({ status: 'anon', me: null });
    };
    window.addEventListener('commerce:unauthorized', out);
    return () => window.removeEventListener('commerce:unauthorized', out);
  }, []);

  const value = useMemo(
    () => ({
      ...state,
      refresh,
      async login(identifier, password) {
        const res = await api.post('/auth/login', { identifier, password });
        setToken(res.token);
        return refresh();
      },
      async register(payload) {
        const res = await api.post('/auth/register', payload);
        setToken(res.token);
        await refresh();
        return res;
      },
      logout() {
        setToken(null);
        setState({ status: 'anon', me: null });
      },
      setOnboarding(onboarding) {
        setState((s) => (s.me ? { ...s, me: { ...s.me, onboarding } } : s));
      },
      can(permission) {
        const me = state.me;
        if (!me) return false;
        return me.isOwner || (me.permissions ?? []).some((p) => p === '*' || p === permission || (p.endsWith('.*') && permission.startsWith(p.slice(0, -1))));
      },
    }),
    [state, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
