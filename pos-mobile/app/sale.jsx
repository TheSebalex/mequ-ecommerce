import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { SafeAreaView } from 'react-native-safe-area-context';
import { orderTotals, priceVes } from '@ecom/pos-core';
import { Button, C, money, s } from '../src/ui.jsx';
import { usePos } from '../src/pos.jsx';

export default function Sale() {
  const router = useRouter();
  const { catalog, cart, addToCart, setQty, clearCart, pending, sync, refreshCatalog, logout } = usePos();
  const [q, setQ] = useState('');
  const [scan, setScan] = useState(false);
  const [perm, askPerm] = useCameraPermissions();
  const t = catalog.tenant;
  const rate = catalog.rates[t.pricingCurrency];

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    return catalog.products.filter((p) => !term || p.name.toLowerCase().includes(term) || (p.sku ?? '').toLowerCase().includes(term) || p.barcode === q.trim()).slice(0, 80);
  }, [catalog.products, q]);

  const totals = useMemo(
    () => orderTotals(cart.map((l) => ({ unitPrice: l.product.price, quantity: l.quantity, taxRate: l.product.taxRate, isExempt: l.product.isExempt })), { pricesIncludeTax: t.pricesIncludeTax }),
    [cart, t.pricesIncludeTax],
  );
  const count = cart.reduce((a, l) => a + l.quantity, 0);

  const onScanned = ({ data }) => {
    setScan(false);
    const hit = catalog.products.find((p) => p.barcode === data);
    if (hit) addToCart(hit); else setQ(data);
  };
  const openScanner = async () => {
    if (!perm?.granted) { const r = await askPerm(); if (!r.granted) return; }
    setScan(true);
  };

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 8 }}>
        <View><Text style={{ fontSize: 17, fontWeight: '800', color: C.ink }}>{t.name}</Text><Text style={s.muted}>{rate ? `BCV ${rate.toLocaleString('es-VE', { minimumFractionDigits: 2 })}` : 'Sin tasa'}</Text></View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {pending ? <Pressable onPress={sync} style={{ backgroundColor: '#fef3c7', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6 }}><Text style={{ color: C.warn, fontWeight: '700', fontSize: 12 }}>{pending} sin enviar ↻</Text></Pressable> : null}
          <Pressable onPress={refreshCatalog}><Text style={{ color: C.principal, fontWeight: '700' }}>Actualizar</Text></Pressable>
          <Pressable onPress={logout}><Text style={{ color: C.muted }}>Salir</Text></Pressable>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16 }}>
        <TextInput style={[s.input, { flex: 1 }]} placeholder="Buscar producto o código" value={q} onChangeText={setQ} autoCapitalize="none" />
        <Pressable onPress={openScanner} accessibilityLabel="Escanear código" style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: C.principal, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 20 }}>📷</Text></Pressable>
      </View>

      <FlatList
        style={{ flex: 1, marginTop: 8 }}
        contentContainerStyle={{ padding: 16, gap: 8 }}
        data={list}
        keyExtractor={(p) => p.variantId}
        ListEmptyComponent={<Text style={[s.muted, { textAlign: 'center', marginTop: 40 }]}>Sin resultados.</Text>}
        renderItem={({ item: p }) => {
          const out = p.trackInventory && p.available <= 0 && !t.allowSalesWithoutStock;
          const inCart = cart.find((l) => l.variantId === p.variantId)?.quantity ?? 0;
          return (
            <Pressable disabled={out} onPress={() => addToCart(p)} style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 12, opacity: out ? 0.4 : 1 }]}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: C.ink }} numberOfLines={2}>{p.name}</Text>
                <Text style={s.muted}>{p.trackInventory ? (p.available <= 0 ? 'Agotado' : `${p.available} disp.`) : p.sku ?? ''}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ fontWeight: '800', color: C.ink }}>{money(p.price, t.pricingCurrency)}</Text>
                {rate ? <Text style={s.muted}>{money(priceVes(p.price, t.pricingCurrency, catalog.rates, t.vesRoundingStep), 'VES')}</Text> : null}
              </View>
              {inCart ? <View style={{ minWidth: 28, height: 28, borderRadius: 14, backgroundColor: C.principal, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontWeight: '800' }}>{inCart}</Text></View> : null}
            </Pressable>
          );
        }}
      />

      {count ? (
        <View style={{ borderTopWidth: 1, borderColor: C.line, backgroundColor: '#fff', padding: 12, gap: 8 }}>
          {cart.map((l) => (
            <View key={l.variantId} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ flex: 1, color: C.ink }} numberOfLines={1}>{l.product.name}</Text>
              <Pressable onPress={() => setQty(l.variantId, l.quantity - 1)} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 20 }}>−</Text></Pressable>
              <Text style={{ width: 24, textAlign: 'center', fontWeight: '800' }}>{l.quantity}</Text>
              <Pressable onPress={() => setQty(l.variantId, l.quantity + 1)} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 20 }}>+</Text></Pressable>
              <Text style={{ width: 70, textAlign: 'right', fontWeight: '700' }}>{money(l.product.price * l.quantity, t.pricingCurrency)}</Text>
            </View>
          ))}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Button variant="ghost" title="Vaciar" onPress={clearCart} style={{ paddingHorizontal: 14 }} />
            <Button style={{ flex: 1 }} disabled={!rate} title={`Cobrar ${money(totals.total, t.pricingCurrency)}${rate ? ` · ${money(priceVes(totals.total, t.pricingCurrency, catalog.rates, 0.01), 'VES')}` : ''}`} onPress={() => router.push('/pay')} />
          </View>
        </View>
      ) : null}

      <Modal visible={scan} animationType="slide" onRequestClose={() => setScan(false)}>
        <CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'code128', 'qr'] }} onBarcodeScanned={onScanned} />
        <View style={{ position: 'absolute', bottom: 40, left: 20, right: 20 }}><Button title="Cancelar" variant="ghost" onPress={() => setScan(false)} /></View>
      </Modal>
    </SafeAreaView>
  );
}
