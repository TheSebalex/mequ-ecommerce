import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { PrimeReactProvider } from 'primereact/api';
import 'primeicons/primeicons.css';
import 'driver.js/dist/driver.css';
import './index.css';
import './assets/theme.css';
import './assets/dashboard.css';
import App from './App.jsx';
import { AuthProvider } from './lib/auth.jsx';
import { ToastProvider } from './lib/toast.jsx';

// El panel siempre usa la piel "dash-mode" del sistema visual (tokens, Comfortaa + Poppins, PrimeReact en píldora).
document.documentElement.classList.add('dash-mode');

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <PrimeReactProvider>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </PrimeReactProvider>
  </React.StrictMode>,
);
