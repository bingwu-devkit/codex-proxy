import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import { getRouter } from './router';
import './styles/globals.css';

const router = getRouter();
const root = document.getElementById('root');
if (!root) throw new Error('Missing renderer root');

createRoot(root).render(
  <QueryClientProvider client={router.options.context.queryClient}>
    <RouterProvider router={router} />
  </QueryClientProvider>
);
