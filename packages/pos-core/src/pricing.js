// Cálculo de totales del punto de venta para Venezuela: precio en moneda de referencia (USD), IVA, cobro
// mixto (Bs / USD / EUR), IGTF y vuelto. Funciones puras: las usa la API para recalcular (el servidor manda)
// y los POS para mostrar el mismo resultado sin conexión.
//
// Convenciones (iguales a database/): importes en moneda de referencia con 4 decimales, en Bs con 2,
// tasas con 8. `rates` = Bs por 1 unidad de cada moneda: { VES: 1, USD: 883.3963, EUR: 988.97 }.

export const round = (value, decimals = 2) => {
  const factor = 10 ** decimals;
  // El signo se separa para que -0.005 y 0.005 se redondeen simétricos (half away from zero).
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(value) * factor + Number.EPSILON * factor)) / factor;
};

export const round4 = (v) => round(v, 4);
export const round2 = (v) => round(v, 2);

/** Bs por 1 unidad de `currency`. Lanza si falta la tasa: nunca se adivina una tasa. */
export const rateOf = (rates, currency) => {
  if (currency === 'VES') return 1;
  const rate = Number(rates?.[currency]);
  if (!Number.isFinite(rate) || rate <= 0) throw new Error(`Falta la tasa de cambio de ${currency}`);
  return rate;
};

/** Convierte un importe entre monedas pasando por bolívares. */
export const convert = (amount, from, to, rates) =>
  from === to ? amount : (amount * rateOf(rates, from)) / rateOf(rates, to);

/**
 * Una línea de venta.
 * @param {{unitPrice:number, quantity:number, discount?:number, taxRate?:number, isExempt?:boolean}} line
 *        discount = monto de descuento de la línea (no porcentaje), en moneda de referencia.
 * @param {{pricesIncludeTax?:boolean}} opts  tenant_settings.prices_include_tax (por defecto sí)
 * @returns {{gross:number, net:number, tax:number, total:number}} `total` = lo que paga el cliente por la línea.
 */
export const priceLine = ({ unitPrice, quantity, discount = 0, taxRate = 16, isExempt = false }, { pricesIncludeTax = true } = {}) => {
  const gross = round4(unitPrice * quantity - discount);
  const rate = isExempt ? 0 : taxRate;
  if (rate === 0) return { gross, net: gross, tax: 0, total: gross };
  if (pricesIncludeTax) {
    const net = round4(gross / (1 + rate / 100));
    return { gross, net, tax: round4(gross - net), total: gross };
  }
  const tax = round4(gross * (rate / 100));
  return { gross, net: gross, tax, total: round4(gross + tax) };
};

/** Totales de un pedido a partir de sus líneas (mismos campos que `orders`). */
export const orderTotals = (lines, opts = {}) => {
  let subtotal = 0;
  let discount = 0;
  let tax = 0;
  let total = 0;
  const priced = lines.map((line) => {
    const p = priceLine(line, opts);
    subtotal += p.net;
    discount += line.discount ?? 0;
    tax += p.tax;
    total += p.total;
    return { ...line, ...p };
  });
  return {
    lines: priced,
    subtotal: round4(subtotal),
    discount_total: round4(discount),
    tax_total: round4(tax),
    total: round4(total),
  };
};

/**
 * IGTF (Impuesto a las Grandes Transacciones Financieras): se cobra sobre los pagos en divisas/cripto
 * cuando el comercio es Contribuyente Especial y el método de pago lo marca (`igtf_applies`).
 * Devuelve el monto en la moneda del pago (igual que `payments.igtf_amount`).
 */
export const igtfFor = ({ amount, currency, methodApplies, isSpecialTaxpayer, igtfRate = 3 }) =>
  methodApplies && isSpecialTaxpayer && currency !== 'VES' ? round4((amount * igtfRate) / 100) : 0;

/**
 * Liquida el cobro de un pedido y reparte los pagos EN ORDEN:
 *  - cada pago abona (`amountOrderCurrency`) hasta cubrir el total; lo que sobra en un pago es VUELTO en la
 *    misma moneda del pago (`changeAmount`), nunca un abono de más;
 *  - el IGTF se calcula sobre lo realmente cobrado en divisa (monto − vuelto), solo si el comercio es
 *    Contribuyente Especial y el método lo marca (`igtfApplies`). `amount` NO incluye el IGTF.
 * @param {{total:number, payments:Array<{currency:string, amount:number, exchangeRate?:number, igtfApplies?:boolean}>,
 *          orderCurrency:string, rates:object, isSpecialTaxpayer?:boolean, igtfRate?:number}} input
 * @returns {{payments:object[], paid:number, remaining:number, change:number, igtfVes:number, status:'paid'|'partial'|'unpaid'}}
 *          `change` en moneda del pedido (suma de los vueltos).
 */
export const settle = ({ total, payments, orderCurrency, rates, isSpecialTaxpayer, igtfRate = 3 }) => {
  const tolerance = 0.005;
  let pending = total;
  let paid = 0;
  let change = 0;
  const out = payments.map((p) => {
    const rate = p.exchangeRate ?? rateOf(rates, p.currency);
    const amountVes = round2(p.amount * rate);
    const full = round4(p.currency === orderCurrency ? p.amount : amountVes / rateOf(rates, orderCurrency));
    const applied = round4(Math.min(full, Math.max(pending, 0)));
    pending = round4(pending - applied);
    paid = round4(paid + applied);
    const excess = round4(full - applied);
    const changeAmount = excess > tolerance && full > 0 ? round4((p.amount * excess) / full) : 0;
    change = round4(change + (changeAmount > 0 ? excess : 0));
    const igtfAmount = igtfFor({
      amount: round4(p.amount - changeAmount),
      currency: p.currency,
      methodApplies: p.igtfApplies,
      isSpecialTaxpayer,
      igtfRate,
    });
    return {
      ...p,
      exchangeRate: rate,
      amountVes,
      amountOrderCurrency: applied,
      changeAmount,
      igtfRate: igtfAmount > 0 ? igtfRate : 0,
      igtfAmount,
      igtfAmountVes: round2(igtfAmount * rate),
    };
  });
  const remaining = pending > tolerance ? pending : 0;
  return {
    payments: out,
    paid,
    remaining,
    change,
    igtfVes: round2(out.reduce((s, p) => s + p.igtfAmountVes, 0)),
    status: paid <= 0 ? 'unpaid' : remaining > 0 ? 'partial' : 'paid',
  };
};

/** Total del pedido en bolívares a la tasa congelada del pedido (orders.total_ves). */
export const totalVes = (total, orderCurrency, rates) => round2(total * rateOf(rates, orderCurrency));

/** Redondeo de precios en Bs al paso del comercio (tenant_settings.ves_rounding_step). */
export const roundToStep = (value, step = 0.01) => round(Math.round(value / step) * step, 4);

export const priceVes = (price, currency, rates, step = 0.01) => roundToStep(price * rateOf(rates, currency), step);
