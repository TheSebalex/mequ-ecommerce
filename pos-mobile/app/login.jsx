import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { Button, ErrorText, Input, s } from '../src/ui.jsx';
import { usePos } from '../src/pos.jsx';

export default function Login() {
  const { server, login } = usePos();
  const [f, setF] = useState({ server, identifier: '', password: '' });
  const [state, setState] = useState({ busy: false, error: null });
  const set = (k) => (v) => setF((c) => ({ ...c, [k]: v }));
  const submit = async () => {
    setState({ busy: true, error: null });
    try {
      await login(f.server, f.identifier.trim(), f.password);
    } catch (e) {
      setState({ busy: false, error: e.isNetwork ? 'No se pudo conectar con el servidor.' : e.message });
    }
  };
  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[s.pad, { flexGrow: 1, justifyContent: 'center' }]} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center', marginBottom: 12 }}>
          <Text style={{ fontSize: 44 }}>🧾</Text>
          <Text style={s.h1}>Comercio POS</Text>
          <Text style={s.muted}>Inicia sesión en tu caja</Text>
        </View>
        <ErrorText>{state.error}</ErrorText>
        <Input label="Servidor" value={f.server} onChangeText={set('server')} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        <Input label="Usuario o correo" value={f.identifier} onChangeText={set('identifier')} autoCapitalize="none" autoCorrect={false} />
        <Input label="Contraseña" value={f.password} onChangeText={set('password')} secureTextEntry />
        <Button title="Entrar" onPress={submit} loading={state.busy} disabled={!f.identifier || !f.password} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
