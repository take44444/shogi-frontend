import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'SHOGI_'), ...process.env };
  const user = env.SHOGI_USER_TARGET ?? 'http://127.0.0.1:18080';
  const gateway = env.SHOGI_GATEWAY_TARGET ?? 'http://127.0.0.1:18083';
  return {
    plugins: [react()],
    server: {
      port: 5174,
      strictPort: true,
      proxy: {
        '/api/me': {
          target: user,
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
        '/api/matchmaking': {
          target: gateway,
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
        '/auth': {
          target: user,
          configure(proxy) {
            proxy.on('proxyRes', (response, request) => {
              if (
                request.url?.startsWith('/auth/google/callback') &&
                response.headers.location === '/me'
              )
                response.headers.location = '/';
            });
          },
        },
        '/ws': { target: gateway, ws: true },
        ...(env.SHOGI_VERIFY_AUTH === '1'
          ? { '/__verify': { target: user } }
          : {}),
      },
    },
  };
});
