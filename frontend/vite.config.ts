import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const gatewayTarget = process.env.VITE_GATEWAY_URL || 'http://localhost:8080';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/chat/ws': {
        target: gatewayTarget,
        ws: true,
      },
      '^/(auth|catalog|cart|chat|payments)(/|$)': {
        target: gatewayTarget,
        configure(proxy) {
          proxy.on('proxyReq', (outgoing, request) => {
            const { host, origin } = request.headers;
            const scheme = 'encrypted' in request.socket && request.socket.encrypted ? 'https' : 'http';
            if (host && origin === `${scheme}://${host}`) {
              outgoing.removeHeader('origin');
            }
          });
        },
      },
    },
  },
});
