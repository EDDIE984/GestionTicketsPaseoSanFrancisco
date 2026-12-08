import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GlobalToaster } from '@/app/components/GlobalToaster';
import { ContingenciaApp } from '@/contingencia/ContingenciaApp';
import '@/styles/index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GlobalToaster />
    <ContingenciaApp />
  </StrictMode>
);
