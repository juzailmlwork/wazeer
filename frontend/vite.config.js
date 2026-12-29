import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const allowedHosts = ['fwr.limecodelabs.com'];
const proxy = { '/api': process.env.VITE_API_PROXY || 'http://localhost:7200' };

export default defineConfig({
  plugins: [react()],
  // `npm run dev`: for working on the code. It reloads open pages on every change and
  // whenever its live connection drops, so it must not be what users are given.
  server: { port: 4200, allowedHosts, proxy },
  // `npm run serve` (what pm2 runs): a built copy, which never reloads by itself. Same
  // port, host check and /api proxy as the dev server.
  preview: { port: 4200, strictPort: true, allowedHosts, proxy },
});