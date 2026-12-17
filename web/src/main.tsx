import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/tokens.css';
import './styles/javafx-controls.css';
import './styles/responsive.css';
import { App } from './App';
import { registerServiceWorker } from './pwa';

registerServiceWorker();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
