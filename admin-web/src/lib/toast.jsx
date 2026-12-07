import { createContext, useCallback, useContext, useMemo, useRef } from 'react';
import { Toast } from 'primereact/toast';
import { errorMessage } from './api.js';

const ToastContext = createContext({ ok() {}, fail() {}, info() {} });
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const ref = useRef(null);
  const show = useCallback((severity, summary, detail) => ref.current?.show({ severity, summary, detail, life: severity === 'error' ? 6000 : 3200 }), []);
  const value = useMemo(
    () => ({
      ok: (summary, detail) => show('success', summary, detail),
      info: (summary, detail) => show('info', summary, detail),
      fail: (error, summary = 'No se pudo completar') => show('error', summary, errorMessage(error)),
    }),
    [show],
  );
  return (
    <ToastContext.Provider value={value}>
      {children}
      <Toast ref={ref} position="top-right" />
    </ToastContext.Provider>
  );
}
