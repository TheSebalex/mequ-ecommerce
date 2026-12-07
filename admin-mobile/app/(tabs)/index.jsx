import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { C, Card, ErrorText, money, s } from '../../src/ui.jsx';
import { useLoad, useSession } from '../../src/session.jsx';

const Stat = ({ label, value, hint, warn }) => (
  <Card style={{ flex: 1, minWidth: '45%' }}>
    <Text style={s.muted}>{label}</Text>
    <Text style={{ fontSize: 22, fontWeight: '800', color: warn ? C.buttons : C.ink }}>{value}</Text>
    {hint ? <Text style={s.muted}>{hint}</Text> : null}
  </Card>
);

export default function Home() {
  const { api, me } = useSession();
  const d = useLoad(() => api.get('/v2/admin/dashboard?days=14'), [api]);
  const x = d.data;
  const rate = x?.rates?.USD;
  const sub = me?.subscription;
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={d.loading} onRefresh={d.reload} />}>
      <Text style={s.h1}>{me?.tenant.name}</Text>
      {sub?.status === 'trialing' ? <Card style={{ backgroundColor: '#e6f7f4' }}><Text style={{ color: C.ink }}>Prueba gratis: te quedan <Text style={{ fontWeight: '800' }}>{sub.daysLeft} días</Text> del plan {sub.planName}.</Text></Card> : null}
      <ErrorText>{d.error}</ErrorText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <Stat label="Ventas (14 d)" value={money(x?.totals.revenue ?? 0)} hint={rate && x ? money(x.totals.revenue * rate, 'VES') : undefined} />
        <Stat label="Pedidos" value={x?.totals.orders ?? '—'} hint={`${x?.totals.openOrders ?? 0} abiertos`} />
        <Stat label="Ticket promedio" value={money(x?.totals.avgTicket ?? 0)} />
        <Stat label="Pagos por verificar" value={x?.totals.pendingPayments ?? '—'} warn={x?.totals.pendingPayments > 0} />
      </View>
      <Card>
        <Text style={s.label}>Tasa del día</Text>
        <Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>{rate ? `1 USD = Bs. ${rate.toLocaleString('es-VE', { minimumFractionDigits: 2 })}` : 'Sin tasa'}</Text>
      </Card>
      <Card style={{ gap: 6 }}>
        <Text style={s.label}>Más vendidos</Text>
        {(x?.topProducts ?? []).map((p) => <View key={p.name} style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: C.ink, flex: 1 }} numberOfLines={1}>{p.name}</Text><Text style={s.muted}>{p.quantity} · {money(p.revenue)}</Text></View>)}
        {!x?.topProducts.length ? <Text style={s.muted}>Aún sin ventas.</Text> : null}
      </Card>
      {x?.lowStock.length ? (
        <Card style={{ gap: 6 }}>
          <Text style={s.label}>Por reponer</Text>
          {x.lowStock.map((l, i) => <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: C.ink, flex: 1 }} numberOfLines={1}>{l.product} · {l.location}</Text><Text style={{ color: C.buttons, fontWeight: '800' }}>{l.available}</Text></View>)}
        </Card>
      ) : null}
    </ScrollView>
  );
}
