import { Redirect, Stack, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ActivityIndicator, View } from 'react-native';
import { PosProvider, usePos } from '../src/pos.jsx';
import { C } from '../src/ui.jsx';

// Guardia de navegación: sin sesión → login; sin turno abierto → turno; con turno → venta.
function Gate() {
  const { ready, token, shift } = usePos();
  const seg = useSegments()[0] ?? '';
  if (!ready) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.principal} /></View>;
  if (!token && seg !== 'login') return <Redirect href="/login" />;
  if (token && !shift && seg !== 'shift') return <Redirect href="/shift" />;
  if (token && shift && (seg === 'login' || seg === 'shift' || seg === '')) return <Redirect href="/sale" />;
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: '#fff' }, headerTintColor: C.ink, headerTitleStyle: { fontWeight: '700' } }}>
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="shift" options={{ title: 'Abrir turno' }} />
      <Stack.Screen name="sale" options={{ headerShown: false }} />
      <Stack.Screen name="pay" options={{ title: 'Cobrar', presentation: 'modal' }} />
      <Stack.Screen name="done" options={{ headerShown: false, gestureEnabled: false }} />
    </Stack>
  );
}

export default function Root() {
  return (
    <SafeAreaProvider>
      <PosProvider>
        <StatusBar style="dark" />
        <Gate />
      </PosProvider>
    </SafeAreaProvider>
  );
}
