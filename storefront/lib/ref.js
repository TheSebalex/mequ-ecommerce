// UUID del pedido generado en el navegador: si el visitante pulsa dos veces "Confirmar", el servidor lo trata
// como el mismo pedido (idempotencia por client_ref).
export const newRef = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
};
