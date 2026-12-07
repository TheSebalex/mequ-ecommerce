import { useState } from 'react';
import { FlatList, RefreshControl, Text, TextInput, View } from 'react-native';
import { C, ErrorText, money, s } from '../../src/ui.jsx';
import { useLoad, useSession } from '../../src/session.jsx';

export default function Products() {
  const { api } = useSession();
  const [q, setQ] = useState('');
  const list = useLoad(() => api.get(`/v2/catalog/products?limit=100&q=${encodeURIComponent(q)}`), [api, q]);
  return (
    <View style={s.screen}>
      <View style={{ padding: 12 }}><TextInput style={s.input} placeholder="Buscar producto, SKU o código" value={q} onChangeText={setQ} autoCapitalize="none" /></View>
      <ErrorText>{list.error}</ErrorText>
      <FlatList
        data={list.data?.items ?? []}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ padding: 12, gap: 8 }}
        refreshControl={<RefreshControl refreshing={list.loading} onRefresh={list.reload} />}
        ListHeaderComponent={<Text style={s.muted}>{list.data?.total ?? 0} productos</Text>}
        renderItem={({ item: p }) => (
          <View style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: C.ink }} numberOfLines={2}>{p.name}</Text>
              <Text style={s.muted}>{p.sku || 'sin SKU'}{p.categoryName ? ` · ${p.categoryName}` : ''}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ fontWeight: '800', color: C.ink }}>{money(p.price)}</Text>
              {p.trackInventory ? <Text style={{ color: p.available <= 0 ? C.danger : p.available < 5 ? C.warn : '#0c7d70', fontWeight: '700', fontSize: 12 }}>{p.available} disp.</Text> : null}
            </View>
          </View>
        )}
      />
    </View>
  );
}
