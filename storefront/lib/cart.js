// Carrito del visitante. Vive en localStorage por tienda (el visitante puede navegar entre páginas y volver);
// los precios del carrito son solo informativos: el servidor los recalcula en el checkout.
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const CartContext = createContext({ items: [], count: 0, add() {}, setQty() {}, remove() {}, clear() {}, subtotal: 0 });
export const useCart = () => useContext(CartContext);

const keyFor = (slug) => `cart:${slug}`;

export const CartProvider = ({ slug, children }) => {
  const [items, setItems] = useState([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      setItems(JSON.parse(localStorage.getItem(keyFor(slug)) || '[]'));
    } catch {
      setItems([]);
    }
    setReady(true);
  }, [slug]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(keyFor(slug), JSON.stringify(items));
    } catch {
      /* almacenamiento bloqueado: el carrito sigue en memoria */
    }
  }, [items, slug, ready]);

  const add = useCallback((product, qty = 1) => {
    setItems((cur) => {
      const found = cur.find((i) => i.variantId === product.variantId);
      if (found) return cur.map((i) => (i.variantId === product.variantId ? { ...i, quantity: Math.min(i.quantity + qty, 99) } : i));
      return [...cur, { variantId: product.variantId, slug: product.slug, name: product.name, price: product.price, priceVes: product.priceVes ?? null, imageUrl: product.imageUrl ?? null, quantity: qty }];
    });
  }, []);
  const setQty = useCallback((variantId, quantity) => setItems((cur) => cur.flatMap((i) => (i.variantId !== variantId ? [i] : quantity > 0 ? [{ ...i, quantity: Math.min(quantity, 99) }] : []))), []);
  const remove = useCallback((variantId) => setItems((cur) => cur.filter((i) => i.variantId !== variantId)), []);
  const clear = useCallback(() => setItems([]), []);

  const value = useMemo(
    () => ({ items, add, setQty, remove, clear, count: items.reduce((s, i) => s + i.quantity, 0), subtotal: items.reduce((s, i) => s + i.price * i.quantity, 0) }),
    [items, add, setQty, remove, clear],
  );
  return createElement(CartContext.Provider, { value }, children);
};
