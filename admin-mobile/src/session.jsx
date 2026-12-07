import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { createApi } from '@ecom/pos-core';

const Ctx = createContext(null);
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children }) {
  const [ready, setReady] = useState(false);
  const [server, setServer] = useState(Constants.expoConfig?.extra?.apiUrl ?? 'http://localhost:3000');
  const [token, setToken] = useState(null);
  const [me, setMe] = useState(null);

  const api = useMemo(() => createApi({ baseUrl: server, getToken: () => token, onUnauthorized: () => setToken(null) }), [server, token]);

  const loadMe = useCallback(async (a) => {
    const data = await a.get('/v2/auth/me');
    setMe(data);
    return data;
  }, []);

  useEffect(() => {
    (async () => {
      const [t, s] = await Promise.all([SecureStore.getItemAsync('admin.token'), AsyncStorage.getItem('admin.server')]);
      if (s) setServer(s);
      if (t) {
        setToken(t);
        try { await loadMe(createApi({ baseUrl: s ?? server, getToken: () => t })); } catch { setToken(null); }
      }
      setReady(true);
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const login = useCallback(async (serverUrl, identifier, password) => {
    const base = serverUrl.replace(/\/$/, '');
    const res = await createApi({ baseUrl: base }).post('/v2/auth/login', { identifier, password });
    const authed = createApi({ baseUrl: base, getToken: () => res.token });
    const data = await authed.get('/v2/auth/me');
    if (!data.onboarding.completed) throw new Error('Termina la configuración del negocio en el panel web para usar la app.');
    await SecureStore.setItemAsync('admin.token', res.token);
    await AsyncStorage.setItem('admin.server', base);
    setServer(base); setToken(res.token); setMe(data);
  }, []);

  const logout = useCallback(async () => {
    await SecureStore.deleteItemAsync('admin.token');
    setToken(null); setMe(null);
  }, []);

  return <Ctx.Provider value={{ ready, server, token, me, api, login, logout }}>{children}</Ctx.Provider>;
}

/** Carga con estado (data/loading/error/reload) para las pantallas. */
export const useLoad = (fn, deps = []) => {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const run = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try { setState({ data: await fn(), loading: false, error: null }); }
    catch (e) { setState((s) => ({ data: s.data, loading: false, error: e.status === 402 ? 'Tu suscripción venció. Renuévala desde el panel web.' : e.message })); }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run };
};
