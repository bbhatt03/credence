import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app.tsx';
import { scrollToTop, startSmoothScroll, withViewTransition } from './motion.ts';
import { setNavigationHooks } from './router.tsx';
import { SessionProvider } from './session.tsx';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('#root element missing');
}

startSmoothScroll();
setNavigationHooks({ transition: withViewTransition, scrollToTop });

createRoot(container).render(
  <StrictMode>
    <SessionProvider>
      <App />
    </SessionProvider>
  </StrictMode>,
);
