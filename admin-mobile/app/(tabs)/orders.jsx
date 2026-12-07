import { useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { C, ErrorText, money, s } from '../../src/ui.jsx';
import { useLoad, useSession } from '../../src/session.jsx';

export const STATUS = { pending: 'Recibido', confirmed: 'Confirmado', preparing: 'Preparando', ready: 'Listo', out_for_delivery: 'En camino', completed: 'Completado', cancelled: 'Cancelado' };
export const PAY = { unpaid: ['Sin pagar', C.danger], pending_verification: ['Por verificar', C.warn], partial: ['Parcial', C.warn], paid: ['Pagado', '#0c7d70'], refunded: ['Reembolsado', C.muted], partially_refunded: ['Reemb. parcial', C.muted] };
const FILTERS = [['', 'Todos'], ['pending_verification', 'Por verificar'], ['unpaid', 'Sin pagar'], ['paid', 'Pagados']];

export default function Orders() {
  const { api } = useSession();
  const router = useRouter();
  const [pay, setPay] = useState('');
  const list = useLoad(() => api.get(`/v2/orders?limit=50${pay ? `&paymentStatus=${pay}` : ''}`), [api, pay]);
  return (
    <View style={s.screen}>
      <View style={{ flexDirection: 'row', gap: 8, padding: 12, flexWrap: 'wrap' }}>
        {FILTERS.map(([v, l]) => (
          <Pressable key={v} onPress={() => setPay(v)} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: pay === v ? C.principal : '#fff', borderWidth: 1, borderColor: C.line }}>
            <Text style={{ color: pay === v ? '#fff' : C.ink, fontWeight: '700', fontSize: 13 }}>{l}</Text>
          </Pressable>
        ))}
      </View>
      <ErrorText>{list.error}</ErrorText>
      <FlatList
        data={list.data?.items ?? []}
        keyExtractor={(o) => o.id}
        contentContainerStyle={{ padding: 12, gap: 8 }}
        refreshControl={<RefreshControl refreshing={list.loading} onRefresh={list.reload} />}
        ListEmptyComponent={!list.loading ? <Text style={[s.muted, { textAlign: 'center', marginTop: 40 }]}>No hay pedidos.</Text> : null}
        renderItem={({ item: o }) => {
          const [label, color] = PAY[o.paymentStatus] ?? [o.paymentStatus, C.muted];
          return (
            <Pressable onPress={() => router.push(`/order/${o.id}`)} style={[s.card, { gap: 4 }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '800', color: C.ink }}>#{o.number} · {o.customerName || 'Consumidor final'}</Text>
                <Text style={{ fontWeight: '800', color: C.ink }}>{money(o.total, o.currency)}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={s.muted}>{new Date(o.placedAt).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })} · {STATUS[o.status] ?? o.status}</Text>
                <Text style={{ color, fontWeight: '700', fontSize: 12 }}>{label}</Text>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}
