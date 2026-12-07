import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Button, Card, ErrorText, Input, s } from '../src/ui.jsx';
import { usePos } from '../src/pos.jsx';

export default function Shift() {
  const { api, catalog, refreshCatalog, setShift, logout } = usePos();
  const [amounts, setAmounts] = useState({});
  const [registerId, setRegisterId] = useState(null);
  const [state, setState] = useState({ busy: false, error: null });

  useEffect(() => { if (!catalog) refreshCatalog(); }, [catalog, refreshCatalog]);
  useEffect(() => { if (catalog && registerId === null) setRegisterId(catalog.registers[0]?.id ?? ''); }, [catalog, registerId]);

  if (!catalog) return <View style={s.screen}><Text style={[s.muted, { padding: 24 }]}>Cargando catálogo…</Text></View>;
  const cash = catalog.paymentMethods.filter((m) => m.type === 'cash');

  const open = async () => {
    setState({ busy: true, error: null });
    try {
      let rid = registerId;
      if (!rid) rid = (await api.post('/v2/pos/registers', { name: 'Caja móvil', locationId: catalog.locationId })).id;
      const res = await api.post('/v2/pos/sessions/open', { registerId: rid, openingAmounts: cash.map((m) => ({ paymentMethodId: m.id, amount: Number(String(amounts[m.id] || '0').replace(',', '.')) || 0 })) });
      await setShift({ sessionId: res.id, registerId: rid, locationId: catalog.registers.find((r) => r.id === rid)?.locationId ?? catalog.locationId });
    } catch (e) {
      setState({ busy: false, error: e.isNetwork ? 'Se necesita conexión para abrir el turno.' : e.message });
    }
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>{catalog.tenant.name}</Text>
      <ErrorText>{state.error}</ErrorText>
      <Card style={{ gap: 8 }}>
        <Text style={s.label}>Caja</Text>
        {catalog.registers.map((r) => <Button key={r.id} variant={registerId === r.id ? 'primary' : 'ghost'} title={`${r.name}${r.openSession ? ' · turno abierto' : ''}`} onPress={() => setRegisterId(r.id)} />)}
        <Button variant={registerId === '' ? 'primary' : 'ghost'} title="+ Crear caja nueva" onPress={() => setRegisterId('')} />
      </Card>
      <Card style={{ gap: 10 }}>
        <Text style={s.label}>Efectivo inicial</Text>
        {cash.map((m) => <Input key={m.id} label={`${m.name} (${m.currency})`} keyboardType="decimal-pad" placeholder="0.00" value={amounts[m.id] ?? ''} onChangeText={(v) => setAmounts((a) => ({ ...a, [m.id]: v }))} />)}
      </Card>
      <Button title="Abrir turno" onPress={open} loading={state.busy} />
      <Button variant="ghost" title="Salir" onPress={logout} />
    </ScrollView>
  );
}
