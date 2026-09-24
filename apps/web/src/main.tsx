import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app.tsx';
import { SessionProvider } from './session.tsx';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('#root element missing');
}
createRoot(container).render(
  <StrictMode>
    <SessionProvider>
      <App />
    </SessionProvider>
  </StrictMode>,
);
