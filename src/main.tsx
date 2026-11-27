import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import { initEcc } from '../src-core/index.js';
import './theme.css';

// The taproot ECC backend must be initialized before any p2tr work.
initEcc();

const el = document.getElementById('root');
if (!el) throw new Error('missing #root element');
createRoot(el).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
