import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { queryClient } from './lib/queries.ts';
import { router } from './app/router.tsx';
import { ImageMenuContext, Toaster, TooltipProvider } from './components/ui/index.ts';
import { imageMenuItems } from './features/chat/image-menu-items.ts';
import { AuthGate } from './features/auth/auth-gate.tsx';
import { trackTabFocus } from './lib/focus-mode.ts';
import { trackErrors } from './lib/last-error.ts';

trackTabFocus();
trackErrors();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ImageMenuContext.Provider value={imageMenuItems}>
          <AuthGate>
            <RouterProvider router={router} />
          </AuthGate>
        </ImageMenuContext.Provider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
