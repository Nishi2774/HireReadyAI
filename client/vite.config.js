import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev/preview only: localhost API + Vite HMR websocket. Production CSP
// (nginx.conf / vercel.json) allows only 'self' + the exact stamped API
// origin — no localhost, no ws:/wss: (the app itself uses no WebSockets).
const devCsp = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; "
  + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; "
  + "connect-src 'self' http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*; "
  + "media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; "
  + "form-action 'self'; frame-ancestors 'none'";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, headers: { 'Content-Security-Policy': devCsp } },
  preview: { port: 5173, headers: { 'Content-Security-Policy': devCsp } },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.js'],
    include: ['src/**/*.{test,spec}.{js,jsx}'],
  },
});
