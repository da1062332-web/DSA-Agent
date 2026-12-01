import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { startPwa } from './pwa/runtime'; // P3-02 (Dipanshu)

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing from index.html');

startPwa();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
