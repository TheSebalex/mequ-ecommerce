// Formato de importes para Venezuela: dólares con punto decimal estándar de la moneda, bolívares con
// separador de miles "." y decimal "," (es-VE).
const SYMBOL = { USD: '$', EUR: '€', VES: 'Bs.' };

export const formatMoney = (value, currency = 'USD') => {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '';
  const n = Number(value);
  if (currency === 'VES') {
    return `Bs. ${new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`;
  }
  return `${SYMBOL[currency] ?? currency + ' '}${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`;
};

export const formatRate = (rate) => (rate ? new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(rate) : '');

export const whatsappUrl = (number, message) => {
  const digits = String(number ?? '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}${message ? `?text=${encodeURIComponent(message)}` : ''}` : '';
};

export const paragraphs = (text) => String(text ?? '').split(/\n{1,}/).map((p) => p.trim()).filter(Boolean);
