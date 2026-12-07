// Cola de ventas sin conexión. Es agnóstica del almacenamiento: cada app inyecta el suyo
// (AsyncStorage en el móvil, IndexedDB/archivo en Electron, localStorage en el navegador).
//
//   store = { get(key) -> Promise<string|null>, set(key, string) -> Promise<void>, remove(key) }
//
// Cada venta lleva un `clientRef` (UUID generado en el dispositivo): el servidor lo usa como llave de
// idempotencia (orders.client_ref), así reintentar una venta enviada a medias nunca la duplica.

const QUEUE_KEY = 'pos.queue.v1';

export const newClientRef = () => {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  // Respaldo (React Native sin crypto): suficiente para idempotencia, no para seguridad.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
};

export const createQueue = (store) => {
  const read = async () => {
    try {
      return JSON.parse((await store.get(QUEUE_KEY)) ?? '[]');
    } catch {
      return [];
    }
  };
  const write = (items) => store.set(QUEUE_KEY, JSON.stringify(items));

  return {
    list: read,
    async size() {
      return (await read()).length;
    },
    /** Encola una venta (el cuerpo de POST /v2/pos/sales). Devuelve la venta con su clientRef. */
    async enqueue(sale) {
      const items = await read();
      const entry = { ...sale, clientRef: sale.clientRef ?? newClientRef(), offlineCreatedAt: sale.offlineCreatedAt ?? new Date().toISOString() };
      items.push({ sale: entry, attempts: 0, lastError: null, queuedAt: entry.offlineCreatedAt });
      await write(items);
      return entry;
    },
    /**
     * Envía en orden cada venta pendiente con `send(sale) -> Promise<{ok:boolean, permanent?:boolean, error?:string}>`.
     * Se detiene en el primer fallo de red (conserva el orden). Un rechazo permanente (4xx de negocio) se aparta
     * como `failed` para revisión manual en lugar de bloquear la cola.
     */
    async flush(send) {
      const items = await read();
      const kept = [];
      let sent = 0;
      let stopped = false;
      for (const item of items) {
        if (stopped) {
          kept.push(item);
          continue;
        }
        let res;
        try {
          res = await send(item.sale);
        } catch (error) {
          res = { ok: false, error: String(error?.message ?? error) };
        }
        if (res.ok) {
          sent += 1;
        } else if (res.permanent) {
          kept.push({ ...item, attempts: item.attempts + 1, lastError: res.error ?? 'Rechazada', failed: true });
        } else {
          kept.push({ ...item, attempts: item.attempts + 1, lastError: res.error ?? 'Sin conexión' });
          stopped = true;
        }
      }
      await write(kept);
      return { sent, pending: kept.filter((i) => !i.failed).length, failed: kept.filter((i) => i.failed).length };
    },
    async clearFailed() {
      await write((await read()).filter((i) => !i.failed));
    },
  };
};
