import { Linking, ScrollView, Text, View } from 'react-native';
import { Button, C, Card, s } from '../../src/ui.jsx';
import { useSession } from '../../src/session.jsx';

const Row = ({ k, v }) => <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.muted}>{k}</Text><Text style={{ fontWeight: '700', color: C.ink }}>{v}</Text></View>;

export default function More() {
  const { me, logout } = useSession();
  if (!me) return null;
  const sub = me.subscription;
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <Card style={{ gap: 6 }}>
        <Text style={s.label}>Cuenta</Text>
        <Row k="Usuario" v={me.user.fullName} />
        <Row k="Rol" v={me.role} />
        <Row k="Comercio" v={me.tenant.name} />
      </Card>
      <Card style={{ gap: 6 }}>
        <Text style={s.label}>Suscripción</Text>
        <Row k="Plan" v={sub.planName ?? '—'} />
        <Row k="Estado" v={{ trialing: 'Prueba gratis', active: 'Activa', past_due: 'Pago pendiente', expired: 'Vencida' }[sub.status] ?? sub.status} />
        <Row k="Días restantes" v={String(sub.daysLeft)} />
        <Text style={s.muted}>Para renovar o cambiar de plan usa el panel web.</Text>
      </Card>
      {me.tenant.storeUrl ? <Button variant="ghost" title="Abrir mi tienda" onPress={() => Linking.openURL(me.tenant.storeUrl)} /> : null}
      <Button variant="ghost" title="Cerrar sesión" onPress={logout} />
    </ScrollView>
  );
}
