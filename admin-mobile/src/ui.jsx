import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

export const C = { principal: '#1ebaa2', buttons: '#c51b7e', ink: '#17211f', muted: '#55615e', canvas: '#f7fbfa', card: '#ffffff', line: 'rgba(23,33,31,0.12)', danger: '#b42318', warn: '#92400e' };

export const money = (n, cur = 'USD') => (cur === 'VES' ? `Bs. ${Number(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `${cur === 'EUR' ? '€' : '$'}${Number(n).toFixed(2)}`);

export const Button = ({ title, onPress, variant = 'primary', disabled, loading, style }) => (
  <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled || loading} style={({ pressed }) => [s.btn, variant === 'primary' ? s.btnPrimary : s.btnGhost, (disabled || loading) && { opacity: 0.4 }, pressed && { opacity: 0.8 }, style]}>
    {loading ? <ActivityIndicator color={variant === 'primary' ? '#fff' : C.ink} /> : <Text style={[s.btnText, variant === 'primary' ? { color: '#fff' } : { color: C.ink }]}>{title}</Text>}
  </Pressable>
);

export const Input = ({ label, style, ...props }) => (
  <View style={{ gap: 4 }}>
    {label ? <Text style={s.label}>{label}</Text> : null}
    <TextInput placeholderTextColor="#9aa5a2" style={[s.input, style]} {...props} />
  </View>
);

export const ErrorText = ({ children }) => (children ? <Text accessibilityRole="alert" style={s.error}>{children}</Text> : null);
export const Card = ({ children, style }) => <View style={[s.card, style]}>{children}</View>;

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.canvas },
  pad: { padding: 16, gap: 12 },
  btn: { minHeight: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  btnPrimary: { backgroundColor: C.buttons },
  btnGhost: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line },
  btnText: { fontSize: 15, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '600', color: C.ink },
  input: { minHeight: 48, borderWidth: 1, borderColor: C.line, borderRadius: 14, paddingHorizontal: 14, fontSize: 16, color: C.ink, backgroundColor: '#fff' },
  error: { backgroundColor: '#fee4e2', color: C.danger, padding: 10, borderRadius: 12, fontSize: 13 },
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 14 },
  h1: { fontSize: 24, fontWeight: '800', color: C.ink },
  muted: { fontSize: 13, color: C.muted },
});
