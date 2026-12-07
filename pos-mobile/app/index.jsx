import { Redirect } from 'expo-router';

// La guardia de _layout.jsx decide el destino real (login, turno o venta).
export default function Index() {
  return <Redirect href="/sale" />;
}
