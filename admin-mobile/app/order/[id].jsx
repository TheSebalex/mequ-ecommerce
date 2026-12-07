import { useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, C, Card, ErrorText, money, s } from '../../src/ui.jsx';
import { useLoad, useSession } from '../../src/session.jsx';

export default function Order() {
  const { id } = useLocalSearchParams();
  const { api } = useSession();
  const o = useLoad(() => api.get(`/v2/orders/${id}`), [api, id]);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const d = o.data;

  const run = async (key, fn) => {
    setBusy(key); setError(null);
    try { await fn(); await o.reload(); } catch (e) { setError(e.message); } finally { setBusy(null); }
  };
  const review = (p, decision) => run(`${p.id}${decision}`, () => api.post(`/v2/orders/${id}/payments/${p.id}/review`, { decision }));
  const cancel = () => Alert.alert('Cancelar pedido', 'Se libera el stock apartado. ¿Continuar?', [{ text: 'No' }, { text: 'Sí, cancelar', style: 'destructive', onPress: () => run('cancel', () => api.post(`/v2/orders/${id}/status`, { status: 'cancelled', reason: 'Cancelado desde la app' })) }]);

  if (!d) return <View style={s.screen}><ErrorText>{o.error}</ErrorText></View>;
  const open = d.fulfillment.some((f) => ['open', 'in_progress', 'ready_for_pickup'].includes(f.status));
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <Text style={s.h1}>Pedido #{d.number}</Text>
      <ErrorText>{error ?? o.error}</ErrorText>
      <Card style={{ gap: 4 }}>
        <Text style={{ fontWeight: '800', color: C.ink }}>{d.customerName || 'Consumidor final'}</Text>
        <Text style={s.muted}>{[d.customerDocument, d.customerPhone].filter(Boolean).join(' · ')}</Text>
        <Text style={s.muted}>{d.status} · {d.paymentStatus} · {d.fulfillmentStatus}</Text>
      </Card>
      <Card style={{ gap: 6 }}>
        {d.items.map((i) => <View key={i.id} style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ flex: 1, color: C.ink }}>{Number(i.quantity)} × {i.product_name}</Text><Text style={{ fontWeight: '700' }}>{money(i.line_total, d.currency)}</Text></View>)}
        <View style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 6, flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ fontWeight: '800' }}>Total</Text><Text style={{ fontWeight: '800' }}>{money(d.total, d.currency)}</Text></View>
        <Text style={[s.muted, { textAlign: 'right' }]}>{money(d.totalVes, 'VES')}</Text>
      </Card>
      <Text style={s.label}>Pagos</Text>
      {d.payments.length === 0 ? <Text style={s.muted}>Sin pagos registrados.</Text> : null}
      {d.payments.map((p) => (
        <Card key={p.id} style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ fontWeight: '700', color: C.ink }}>{p.method}</Text><Text style={{ fontWeight: '800' }}>{money(p.amount, p.currency)}</Text></View>
          <Text style={s.muted}>{p.reference ? `Ref. ${p.reference} · ` : ''}{p.status}</Text>
          {p.status === 'pending_verification' ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button title="Confirmar" style={{ flex: 1 }} loading={busy === `${p.id}confirm`} onPress={() => review(p, 'confirm')} />
              <Button title="Rechazar" variant="ghost" style={{ flex: 1 }} loading={busy === `${p.id}reject`} onPress={() => review(p, 'reject')} />
            </View>
          ) : null}
        </Card>
      ))}
      {open ? <Button title="Despachar / entregar" loading={busy === 'fulfill'} onPress={() => run('fulfill', () => api.post(`/v2/orders/${id}/fulfill`, {}))} /> : null}
      {!['completed', 'cancelled'].includes(d.status) ? <Button variant="ghost" title="Cancelar pedido" onPress={cancel} /> : null}
    </ScrollView>
  );
}
