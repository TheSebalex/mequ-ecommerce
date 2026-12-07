import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueue, igtfFor, orderTotals, priceLine, priceVes, rateOf, round, settle } from '../src/index.js';

const rates = { VES: 1, USD: 883.3963, EUR: 988.97203073 };

test('round: simétrico y sin errores de punto flotante', () => {
  assert.equal(round(1.005, 2), 1.01);
  assert.equal(round(-1.005, 2), -1.01);
  assert.equal(round(2.675, 2), 2.68);
  assert.equal(round(0.1 + 0.2, 4), 0.3);
});

test('rateOf: VES=1 y falla si falta una tasa', () => {
  assert.equal(rateOf(rates, 'VES'), 1);
  assert.throws(() => rateOf(rates, 'COP'), /COP/);
});

test('priceLine: precio con IVA incluido (16%)', () => {
  const l = priceLine({ unitPrice: 4.5, quantity: 4, taxRate: 16 });
  assert.equal(l.total, 18);
  assert.equal(l.net, 15.5172);
  assert.equal(l.tax, 2.4828);
});

test('priceLine: precio sin IVA incluido suma el impuesto', () => {
  const l = priceLine({ unitPrice: 10, quantity: 1, taxRate: 16 }, { pricesIncludeTax: false });
  assert.deepEqual(l, { gross: 10, net: 10, tax: 1.6, total: 11.6 });
});

test('priceLine: exento no genera IVA y el descuento se resta antes del impuesto', () => {
  assert.equal(priceLine({ unitPrice: 5, quantity: 2, isExempt: true }).tax, 0);
  const l = priceLine({ unitPrice: 10, quantity: 2, discount: 4, taxRate: 16 });
  assert.equal(l.total, 16);
});

test('orderTotals: suma líneas y conserva el detalle', () => {
  const t = orderTotals([
    { unitPrice: 4.5, quantity: 4, taxRate: 16 },
    { unitPrice: 2, quantity: 1, isExempt: true },
  ]);
  assert.equal(t.total, 20);
  assert.equal(t.tax_total, 2.4828);
  assert.equal(t.subtotal, 17.5172);
  assert.equal(t.lines.length, 2);
});

test('igtfFor: solo divisas + contribuyente especial + método marcado', () => {
  assert.equal(igtfFor({ amount: 10, currency: 'USD', methodApplies: true, isSpecialTaxpayer: true }), 0.3);
  assert.equal(igtfFor({ amount: 10, currency: 'USD', methodApplies: true, isSpecialTaxpayer: false }), 0);
  assert.equal(igtfFor({ amount: 10, currency: 'USD', methodApplies: false, isSpecialTaxpayer: true }), 0);
  assert.equal(igtfFor({ amount: 5000, currency: 'VES', methodApplies: true, isSpecialTaxpayer: true }), 0);
});

test('settle: pago mixto $10 efectivo (IGTF) + resto en Bs = pedido pagado (caso del test de la base)', () => {
  const total = 18;
  const restoBs = round((total - 10) * rates.USD, 2);
  const s = settle({
    total,
    orderCurrency: 'USD',
    rates,
    isSpecialTaxpayer: true,
    payments: [
      { currency: 'USD', amount: 10, igtfApplies: true },
      { currency: 'VES', amount: restoBs, igtfApplies: false },
    ],
  });
  assert.equal(s.status, 'paid');
  assert.equal(s.remaining, 0);
  assert.equal(s.change, 0);
  assert.equal(s.payments[0].igtfAmount, 0.3);
  assert.equal(s.igtfVes, 265.02); // 0,30 USD x 883,3963
});

test('settle: pago menor queda parcial y sobrepago genera vuelto', () => {
  const parcial = settle({ total: 20, orderCurrency: 'USD', rates, payments: [{ currency: 'USD', amount: 5 }] });
  assert.equal(parcial.status, 'partial');
  assert.equal(parcial.remaining, 15);
  const vuelto = settle({ total: 9, orderCurrency: 'USD', rates, payments: [{ currency: 'USD', amount: 10 }] });
  assert.equal(vuelto.status, 'paid');
  assert.equal(vuelto.paid, 9);
  assert.equal(vuelto.change, 1);
  assert.equal(vuelto.payments[0].amountOrderCurrency, 9);
  assert.equal(vuelto.payments[0].changeAmount, 1); // vuelto en la moneda del pago
  assert.equal(settle({ total: 9, orderCurrency: 'USD', rates, payments: [] }).status, 'unpaid');
});

test('priceVes: precio en Bs con el paso de redondeo del comercio', () => {
  assert.equal(priceVes(4.5, 'USD', rates), 3975.28);
  assert.equal(priceVes(4.5, 'USD', rates, 1), 3975);
});

test('cola offline: orden, reintento y rechazo permanente no bloquea', async () => {
  const mem = new Map();
  const store = { get: async (k) => mem.get(k) ?? null, set: async (k, v) => void mem.set(k, v), remove: async (k) => void mem.delete(k) };
  const q = createQueue(store);
  const a = await q.enqueue({ items: [1] });
  await q.enqueue({ items: [2] });
  await q.enqueue({ items: [3] });
  assert.match(a.clientRef, /^[0-9a-f-]{36}$/);
  assert.equal(await q.size(), 3);

  // sin red: se detiene en la primera y conserva las demás
  let r = await q.flush(async () => ({ ok: false, error: 'offline' }));
  assert.deepEqual(r, { sent: 0, pending: 3, failed: 0 });

  // la 1.ª sale, la 2.ª es rechazada de forma permanente, la 3.ª sale
  const seen = [];
  r = await q.flush(async (sale) => {
    seen.push(sale.items[0]);
    return sale.items[0] === 2 ? { ok: false, permanent: true, error: 'Sin stock' } : { ok: true };
  });
  assert.deepEqual(seen, [1, 2, 3]);
  assert.deepEqual(r, { sent: 2, pending: 0, failed: 1 });
  const left = await q.list();
  assert.equal(left[0].failed, true);
  assert.equal(left[0].lastError, 'Sin stock');
  await q.clearFailed();
  assert.equal(await q.size(), 0);
});

test('settle: el IGTF se calcula sobre lo cobrado neto del vuelto', () => {
  // Paga $20 en efectivo por una compra de $18 (contribuyente especial): vuelto $2, IGTF sobre $18.
  const s = settle({
    total: 18, orderCurrency: 'USD', rates, isSpecialTaxpayer: true,
    payments: [{ currency: 'USD', amount: 20, igtfApplies: true }],
  });
  assert.equal(s.payments[0].changeAmount, 2);
  assert.equal(s.payments[0].igtfAmount, 0.54);
  assert.equal(s.payments[0].amountOrderCurrency, 18);
});

test('settle: un pago de más después de cubrir el total es vuelto completo', () => {
  const s = settle({
    total: 5, orderCurrency: 'USD', rates,
    payments: [{ currency: 'USD', amount: 5 }, { currency: 'USD', amount: 3 }],
  });
  assert.equal(s.paid, 5);
  assert.equal(s.payments[1].amountOrderCurrency, 0);
  assert.equal(s.payments[1].changeAmount, 3);
  assert.equal(s.change, 3);
});

test('settle: pago en bolívares de un pedido en USD convierte a la tasa', () => {
  const bs = round(9 * rates.USD, 2);
  const s = settle({ total: 9, orderCurrency: 'USD', rates, payments: [{ currency: 'VES', amount: bs }] });
  assert.equal(s.status, 'paid');
  assert.equal(s.change, 0);
});
