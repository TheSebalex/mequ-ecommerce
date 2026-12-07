import { Tabs } from 'expo-router';
import { Text } from 'react-native';
import { C } from '../../src/ui.jsx';

const icon = (e) => ({ color }) => <Text style={{ fontSize: 20, opacity: color === C.principal ? 1 : 0.55 }}>{e}</Text>;

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: C.principal, headerStyle: { backgroundColor: '#fff' }, headerTitleStyle: { fontWeight: '700' } }}>
      <Tabs.Screen name="index" options={{ title: 'Inicio', tabBarIcon: icon('🏠') }} />
      <Tabs.Screen name="orders" options={{ title: 'Pedidos', tabBarIcon: icon('🧾') }} />
      <Tabs.Screen name="products" options={{ title: 'Productos', tabBarIcon: icon('📦') }} />
      <Tabs.Screen name="more" options={{ title: 'Más', tabBarIcon: icon('⚙️') }} />
    </Tabs>
  );
}
