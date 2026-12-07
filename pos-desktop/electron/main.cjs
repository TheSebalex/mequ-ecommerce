// Proceso principal de Electron. El renderer no tiene acceso a Node (contextIsolation + sin nodeIntegration):
// solo ve las funciones expuestas en preload.cjs (impresión de tickets y ajustes locales).
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const isDev = Boolean(process.env.POS_DEV_URL);
const settingsFile = () => path.join(app.getPath('userData'), 'pos-settings.json');
const readSettings = () => {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
};

function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#f7fbfa',
    title: 'Comercio POS',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Enlaces externos al navegador del sistema; la ventana nunca navega fuera de la app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://') && !(isDev && url.startsWith(process.env.POS_DEV_URL))) e.preventDefault();
  });
  if (isDev) win.loadURL(process.env.POS_DEV_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

// Impresión de tickets: se renderiza el HTML en una ventana oculta y se manda a la impresora (silenciosa si hay una
// configurada, p. ej. térmica de 80 mm; si no, abre el diálogo del sistema).
ipcMain.handle('print:receipt', async (_e, html) => {
  if (typeof html !== 'string' || html.length > 400_000) throw new Error('Ticket inválido');
  const { printerName, silent } = readSettings();
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await new Promise((resolve) => {
      win.webContents.print({ silent: Boolean(silent && printerName), deviceName: printerName || undefined, printBackground: true, margins: { marginType: 'none' } }, (ok, reason) => resolve({ ok, reason: reason || null }));
    });
  } finally {
    win.destroy();
  }
});

ipcMain.handle('printers:list', async (e) => e.sender.getPrintersAsync().then((list) => list.map((p) => ({ name: p.name, isDefault: p.isDefault }))));
ipcMain.handle('settings:get', () => readSettings());
ipcMain.handle('settings:set', (_e, patch) => {
  const next = { ...readSettings(), ...(patch && typeof patch === 'object' ? patch : {}) };
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return next;
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
