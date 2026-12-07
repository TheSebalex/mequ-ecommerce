// Recorrido guiado OBLIGATORIO del registro (último paso). Resalta cada sección del panel con driver.js.
// Se ejecuta sobre un panel de demostración (sin pedir datos a la API, que sigue bloqueada hasta terminar), así
// que cada ancla existe aunque el comercio aún no tenga productos ni pedidos.
export const TOUR_STEPS = [
  {
    selector: '[data-tour="tour-hero"]',
    title: 'Bienvenido a tu panel',
    description: 'Este recorrido te muestra dónde está todo. Dura un par de minutos y es el último paso del registro: no se puede saltar.',
    side: 'bottom',
  },
  {
    selector: '[data-tour="nav-dashboard"]',
    title: 'Inicio',
    description: 'Ventas de los últimos días, pedidos abiertos, productos más vendidos, alertas de inventario y la tasa BCV del día.',
    side: 'right',
  },
  {
    selector: '[data-tour="nav-products"]',
    title: 'Productos',
    description: 'Tu catálogo: precio en dólares con conversión automática a bolívares, código de barras, IVA y fotos.',
    side: 'right',
  },
  {
    selector: '[data-tour="nav-inventory"]',
    title: 'Inventario',
    description: 'Existencias por sede, ajustes, traslados entre tiendas y depósitos, conteos y alertas de reposición.',
    side: 'right',
  },
  {
    selector: '[data-tour="nav-orders"]',
    title: 'Pedidos',
    description: 'Todo lo que se vende: tienda online, punto de venta y WhatsApp. Confirma pagos, prepara y despacha desde aquí.',
    side: 'right',
  },
  {
    selector: '[data-tour="nav-customers"]',
    title: 'Clientes',
    description: 'Tus clientes con cédula/RIF, crédito a plazo para ventas B2B y saldo a favor.',
    side: 'right',
  },
  {
    selector: '[data-tour="nav-store"]',
    title: 'Tienda online',
    description: 'Cambia de plantilla, ajusta colores y edita tus páginas arrastrando bloques con el editor visual.',
    side: 'right',
  },
  {
    selector: '[data-tour="nav-domains"]',
    title: 'Dominios',
    description: 'Tu tienda ya tiene una dirección gratis. Aquí conectas tu propio dominio (por ejemplo, www.minegocio.com).',
    side: 'right',
  },
  {
    selector: '[data-tour="nav-billing"]',
    title: 'Suscripción',
    description: 'Tu plan, los días de prueba que te quedan y cómo pagar (Pago Móvil, Zelle, USDT…).',
    side: 'right',
  },
  {
    selector: '[data-tour="nav-settings"]',
    title: 'Configuración',
    description: 'Datos fiscales, IGTF, métodos de pago, equipo (cajeros y vendedores) y tasas de cambio.',
    side: 'right',
  },
  {
    selector: '[data-tour="tour-apps"]',
    title: 'Vende desde tu teléfono o tu PC',
    description: 'Instala la app de punto de venta (celular o escritorio) para facturar en caja, y la app administrativa para ver tu negocio donde estés.',
    side: 'top',
  },
];
