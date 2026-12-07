const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('posNative', {
  printReceipt: (html) => ipcRenderer.invoke('print:receipt', html),
  listPrinters: () => ipcRenderer.invoke('printers:list'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
});
