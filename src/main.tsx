import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { browserController } from './state/controller';
import { createJournal } from './state/journal';
import './ui/style.css';

const controller =
  location.pathname === '/demo'
    ? null
    : browserController(
        createJournal({
          getItem: (key) => localStorage.getItem(key),
          setItem: (key, value) => localStorage.setItem(key, value),
        }),
      );
const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(
  <StrictMode>
    <App controller={controller} />
  </StrictMode>,
);
if (import.meta.hot) import.meta.hot.dispose(() => controller?.dispose());
