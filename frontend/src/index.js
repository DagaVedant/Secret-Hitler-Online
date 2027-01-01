import React from 'react';
import ReactDOM from 'react-dom';
import './index.css';
import './variables.css';
import './fonts.css';
import App from './App';
import InstallGate, { needsInstall } from './util/InstallGate';

ReactDOM.render(
  <React.StrictMode>
    {needsInstall() ? <InstallGate /> : <App />}
  </React.StrictMode>,
  document.getElementById('root')
);

// Offline shell: register the service worker in production builds only.
if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => {
      console.warn('Service worker registration failed:', err);
    });
  });
}
