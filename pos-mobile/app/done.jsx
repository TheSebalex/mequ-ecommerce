import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Print from 'expo-print';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, C, money, s } from '../src/ui.jsx';
import { usePos } from '../src/pos.jsx';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const receiptHtml = (r) => `<html><body style="font-family:monospace;font-size:12px;width:72mm">
<h3 style="text-align:center">${esc(r.business.name)}</h3><p style="text-align:center">${r.business.rif ? `RIF ${esc(r.business.rif)}` : ''}</p>
<p>${r.invoice ? `FACTURA ${esc(r.invoice.series)}-${esc(r.invoice.number)}` : 'NOTA DE ENTREGA'} · #${r.number}<br>${new Date(r.placedAt).toLocaleString('es-VE')}<br>${esc(r.customer?.name || 'Consumidor final')}</p><hr>
${r.items.map((i) => `<div>${esc(i.name)}<br>${i.quantity} x ${i.unitPrice.toFixed(2)} <b style="float:right">${i.total.toFixed(2)}</b></div>`).join('')}<hr>
<div>IVA <span style="float:right">${r.taxTotal.toFixed(2)}</span></div><div><b>TOTAL ${r.currency} <span style="float:right">${r.total.toFixed(2)}</span></b></div>
<div>Total Bs (tasa ${r.exchangeRate}) <span style="float:right">${r.totalVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}</span></div><hr>
${r.payments.map((p) => `<div>${esc(p.method)}${p.reference ? ` #${esc(p.reference)}` : ''} <span style="float:right">${p.amount.toFixed(2)} ${p.currency}</span></div>${p.igtf ? `<div>&nbsp;IGTF <span style="float:right">${p.igtf.toFixed(2)}</span></div>` : ''}${p.change ? `<div>&nbsp;Vuelto <span style="float:right">${p.change.toFixed(2)}</span></div>` : ''}`).join('')}
<p style="text-align:center">¡Gracias por su compra!</p></body></html>`;

export default function Done() {
  const router = useRouter();
  const { lastReceipt, clearCart, catalog } = usePos();
  const [printing, setPrinting] = useState(false);
  const r = lastReceipt?.receipt;
  const offline = lastReceipt?.offline;
  const change = (r?.payments ?? []).filter((p) => p.change > 0);

  const print = async () => {
    if (!r) return;
    setPrinting(true);
    try { await Print.printAsync({ html: receiptHtml(r) }); } finally { setPrinting(false); }
  };
  useEffect(() => { clearCart(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <SafeAreaView style={[s.screen, { justifyContent: 'center', padding: 24, gap: 14 }]}>
      <Text style={{ fontSize: 56, textAlign: 'center' }}>{offline ? '📴' : '✅'}</Text>
      <Text style={[s.h1, { textAlign: 'center' }]}>{offline ? 'Venta guardada sin conexión' : `Venta #${r?.number} registrada`}</Text>
      <Text style={[s.muted, { textAlign: 'center' }]}>{offline ? 'Se enviará sola cuando vuelva la conexión.' : r?.invoice ? `Factura ${r.invoice.series}-${r.invoice.number}` : 'Pagada y despachada'}</Text>
      {change.map((p, i) => <View key={i} style={{ backgroundColor: '#fef3c7', borderRadius: 14, padding: 12 }}><Text style={{ textAlign: 'center', fontSize: 20, fontWeight: '800', color: C.warn }}>Vuelto: {money(p.change, p.currency)}</Text></View>)}
      {r ? <Button variant="ghost" title="Imprimir / compartir ticket" onPress={print} loading={printing} /> : null}
      <Button title="Nueva venta" onPress={() => router.replace('/sale')} />
      <Text style={[s.muted, { textAlign: 'center' }]}>{catalog?.tenant?.name}</Text>
    </SafeAreaView>
  );
}
