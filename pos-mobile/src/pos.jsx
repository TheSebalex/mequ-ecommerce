// Estado del POS móvil: sesión, catálogo guardado (venta sin conexión), turno, carrito y cola de ventas pendientes.
// Los importes salen de @ecom/pos-core (el servidor recalcula con el mismo código).
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { createApi, createQueue, newClientRef, sendSale } from '@ecom/pos-core';

const KEYS = { token: 'pos.token', server: 'pos.server', catalog: 'pos.catalog', shift: 'pos.shift', device: 'pos.device' };
const store = { get: (k) => AsyncStorage.getItem(k), set: (k, v) => AsyncStorage.setItem(k, v), remove: (k) => AsyncStorage.removeItem(k) };
const queue = createQueue(store);
const PosContext = createContext(null);
export const usePos = () => useContext(PosContext);

export function PosProvider({ children }) {
  const [ready, setReady] = useState(false);
  const [server, setServer] = useState(Constants.expoConfig?.extra?.apiUrl ?? 'http://localhost:3000');
  const [token, setToken] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [shift, setShiftState] = useState(null);
  const [cart, setCart] = useState([]); // { variantId, product, quantity }
  const [customer, setCustomer] = useState(null);
  const [pending, setPending] = useState(0);
  const [lastReceipt, setLastReceipt] = useState(null);

  const api = useMemo(() => createApi({ baseUrl: server, getToken: () => token }), [server, token]);

  useEffect(() => {
    (async () => {
      const [t, s, c, sh] = await Promise.all([SecureStore.getItemAsync(KEYS.token), AsyncStorage.getItem(KEYS.server), AsyncStorage.getItem(KEYS.catalog), AsyncStorage.getItem(KEYS.shift)]);
      if (s) setServer(s);
      if (t) setToken(t);
      if (c) setCatalog(JSON.parse(c));
      if (sh) setShiftState(JSON.parse(sh));
      setPending(await queue.size());
      setReady(true);
    })();
  }, []);

  const deviceId = useCallback(async () => {
    let id = await AsyncStorage.getItem(KEYS.device);
    if (!id) { id = newClientRef(); await AsyncStorage.setItem(KEYS.device, id); }
    return id;
  }, []);

  const login = useCallback(async (serverUrl, identifier, password) => {
    const base = serverUrl.replace(/\/$/, '');
    const a = createApi({ baseUrl: base });
    const res = await a.post('/v2/auth/login', { identifier, password });
    const authed = createApi({ baseUrl: base, getToken: () => res.token });
    const me = await authed.get('/v2/auth/me');
    if (!me.onboarding.completed) throw new Error('Termina la configuración del negocio en el panel web antes de usar la caja.');
    if (!me.subscription.features?.pos) throw new Error('Tu plan no incluye punto de venta.');
    await SecureStore.setItemAsync(KEYS.token, res.token);
    await AsyncStorage.setItem(KEYS.server, base);
    setServer(base);
    setToken(res.token);
  }, []);

  const logout = useCallback(async () => {
    await SecureStore.deleteItemAsync(KEYS.token);
    await AsyncStorage.multiRemove([KEYS.catalog, KEYS.shift]);
    setToken(null); setCatalog(null); setShiftState(null); setCart([]);
  }, []);

  const refreshCatalog = useCallback(async () => {
    try {
      const data = await api.get('/v2/pos/bootstrap');
      await AsyncStorage.setItem(KEYS.catalog, JSON.stringify(data));
      setCatalog(data);
      return { ok: true };
    } catch (e) {
      if (e.status === 401) await logout();
      return { ok: false, offline: e.isNetwork, error: e.message };
    }
  }, [api, logout]);

  const setShift = useCallback(async (s) => {
    setShiftState(s);
    if (s) await AsyncStorage.setItem(KEYS.shift, JSON.stringify(s)); else await AsyncStorage.removeItem(KEYS.shift);
  }, []);

  const sync = useCallback(async () => {
    const res = await queue.flush(sendSale(api));
    setPending(await queue.size());
    return res;
  }, [api]);

  const addToCart = useCallback((product, qty = 1) => setCart((c) => {
    const found = c.find((l) => l.variantId === product.variantId);
    return found ? c.map((l) => (l.variantId === product.variantId ? { ...l, quantity: l.quantity + qty } : l)) : [...c, { variantId: product.variantId, product, quantity: qty }];
  }), []);
  const setQty = useCallback((id, q) => setCart((c) => c.flatMap((l) => (l.variantId !== id ? [l] : q > 0 ? [{ ...l, quantity: q }] : []))), []);
  const clearCart = useCallback(() => { setCart([]); setCustomer(null); }, []);

  /** Envía la venta; si no hay red la deja en la cola con su hora real y devuelve { offline: true }. */
  const submitSale = useCallback(async ({ payments, allowCredit }) => {
    const sale = {
      clientRef: newClientRef(), sessionId: shift.sessionId, deviceId: await deviceId(),
      customer: customer ? (customer.id ? { id: customer.id } : customer) : undefined,
      items: cart.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
      payments: payments.map((p) => ({ paymentMethodId: p.method.id, amount: p.amount, reference: p.reference || undefined })),
      allowCredit: allowCredit || undefined,
    };
    try {
      const res = await api.post('/v2/pos/sales', sale);
      setLastReceipt({ receipt: res.receipt, offline: false });
      return { offline: false };
    } catch (e) {
      if (!e.isNetwork) throw e;
      await queue.enqueue(sale);
      setPending(await queue.size());
      setLastReceipt({ receipt: null, offline: true });
      return { offline: true };
    }
  }, [api, shift, cart, customer, deviceId]);

  const value = { ready, server, token, api, catalog, shift, setShift, cart, addToCart, setQty, clearCart, customer, setCustomer, pending, lastReceipt, login, logout, refreshCatalog, sync, submitSale };
  return <PosContext.Provider value={value}>{children}</PosContext.Provider>;
}
