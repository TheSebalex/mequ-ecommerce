import { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { orderTotals, round2, settle } from '@ecom/pos-core';
import { Button, C, Card, ErrorText, Input, money, s } from '../src/ui.jsx';
import { usePos } from '../src/pos.jsx';

const num = (v) => Number(String(v).replace(',', '.')) || 0;

// Cobro mixto: mismas reglas que el servidor (settle de @ecom/pos-core): abono, vuelto por moneda e IGTF.
export default function Pay() {
  const router = useRouter();
  const { catalog, cart, customer, submitSale } = usePos();
  const t = catalog.tenant;
  const [rows, setRows] = useState([]);
  const [state, setState] = useState({ busy: false, error: null });

  const total = useMemo(() => orderTotals(cart.map((l) => ({ unitPrice: l.product.price, quantity: l.quantity, taxRate: l.product.taxRate, isExempt: l.product.isExempt })), { pricesIncludeTax: t.pricesIncludeTax }).total, [cart, t.pricesIncludeTax]);
  const payments = rows.filter((r) => num(r.amount) > 0).map((r) => ({ method: r.method, currency: r.method.currency, amount: num(r.amount), igtfApplies: r.method.igtfApplies, reference: r.reference }));
  const sale = useMemo(() => {
    try { return settle({ total, payments, orderCurrency: t.pricingCurrency, rates: catalog.rates, isSpecialTaxpayer: t.isSpecialTaxpayer, igtfRate: t.igtfRate }); }
    catch (e) { return { status: 'unpaid', paid: 0, remaining: total, change: 0, payments: [], error: e.message }; }
  }, [rows, total]); // eslint-disable-line react-hooks/exhaustive-deps

  const missingIn = (m) => {
    const remaining = sale.remaining > 0 ? sale.remaining : total;
    const ves = remaining * (catalog.rates[t.pricingCurrency] ?? 1);
    return round2(m.currency === t.pricingCurrency ? remaining : ves / (catalog.rates[m.currency] ?? 1));
  };
  const add = (m) => setRows((r) => [...r, { id: String(Date.now() + r.length), method: m, amount: String(missingIn(m)), reference: '' }]);
  const upd = (id, p) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const needRef = rows.some((r) => num(r.amount) > 0 && r.method.requiresReference && !r.reference.trim());
  const canCredit = customer?.paymentTermsDays > 0;
  const ready = (sale.status === 'paid' || canCredit) && !needRef && rows.length > 0;

  const confirm = async () => {
    setState({ busy: true, error: null });
    try {
      await submitSale({ payments: sale.payments.map((p, i) => ({ ...p, method: payments[i].method, reference: payments[i].reference })), allowCredit: canCredit && sale.status !== 'paid' });
      router.replace('/done');
    } catch (e) {
      setState({ busy: false, error: e.message });
    }
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Card>
        <Text style={s.muted}>Total a cobrar</Text>
        <Text style={{ fontSize: 30, fontWeight: '800', color: C.ink }}>{money(total, t.pricingCurrency)}</Text>
        <Text style={s.muted}>{money(total * catalog.rates[t.pricingCurrency], 'VES')}</Text>
      </Card>
      <ErrorText>{state.error ?? sale.error}</ErrorText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {catalog.paymentMethods.map((m) => <Button key={m.id} variant="ghost" title={`+ ${m.name}`} onPress={() => add(m)} style={{ minHeight: 40, paddingHorizontal: 14 }} />)}
      </View>
      {rows.map((r) => (
        <Card key={r.id} style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '700', color: C.ink }}>{r.method.name} ({r.method.currency})</Text>
            <Text onPress={() => setRows((x) => x.filter((y) => y.id !== r.id))} style={{ color: C.danger, fontWeight: '700' }}>Quitar</Text>
          </View>
          <Input keyboardType="decimal-pad" value={r.amount} onChangeText={(v) => upd(r.id, { amount: v })} />
          {r.method.requiresReference ? <Input placeholder="Referencia bancaria (obligatoria)" value={r.reference} onChangeText={(v) => upd(r.id, { reference: v })} /> : null}
        </Card>
      ))}
      <Card style={{ gap: 6 }}>
        <Row label="Abonado" value={money(sale.paid, t.pricingCurrency)} />
        {sale.remaining > 0 ? <Row label="Falta" value={money(sale.remaining, t.pricingCurrency)} color={C.danger} /> : null}
        {sale.change > 0 ? sale.payments.filter((p) => p.changeAmount > 0).map((p, i) => <Row key={i} label="Vuelto" value={money(p.changeAmount, p.currency)} color={C.warn} />) : null}
        {sale.igtfVes > 0 ? <Row label={`IGTF ${t.igtfRate}%`} value={money(sale.igtfVes, 'VES')} /> : null}
        {canCredit && sale.status !== 'paid' ? <Text style={s.muted}>Cliente con crédito a {customer.paymentTermsDays} días: se registra el saldo por cobrar.</Text> : null}
      </Card>
      <Button title={sale.status === 'paid' ? 'Confirmar cobro' : 'Registrar a crédito'} disabled={!ready} loading={state.busy} onPress={confirm} />
    </ScrollView>
  );
}

const Row = ({ label, value, color }) => (
  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.muted}>{label}</Text><Text style={{ fontWeight: '800', color: color ?? C.ink }}>{value}</Text></View>
);
