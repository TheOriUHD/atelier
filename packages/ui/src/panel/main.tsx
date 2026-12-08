// The browser extension's side panel (Chrome's side panel, Firefox's sidebar): the app's own chat, built into the
// extension by vite.panel.config.ts. See panel-app.tsx.
import '../styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../lib/queries.ts';
import { ImageMenuContext, Toaster, TooltipProvider } from '../components/ui/index.ts';
import { imageMenuItems } from '../features/chat/image-menu-items.ts';
import { PanelRoot } from './panel-app.tsx';
import { getTransport } from '../lib/platform.ts';
import { startPanelBlobs } from './blobs.ts';

// Connects at once: the panel shows the chat once the app has answered. Stored files come over the same connection.
startPanelBlobs(getTransport());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ImageMenuContext.Provider value={imageMenuItems}>
          <PanelRoot />
        </ImageMenuContext.Provider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
