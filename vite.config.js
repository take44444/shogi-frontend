import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const browserEdge = 'http://127.0.0.1:8082';
const loginProxy = {
  '/auth/': {
    target: browserEdge,
    configure(proxy) {
      proxy.on('error', (_error, request) => {
        request.url = request.url.split('?')[0];
      });
    },
  },
  '^/me(?:\\?|$)': { target: browserEdge },
  '/matchmaking/': { target: browserEdge },
  '/ws/games/': { target: browserEdge, ws: true },
  '/users/': { target: 'http://127.0.0.1:8081' },
};

export default defineConfig(({ command, isPreview, mode }) => ({
  define: { __MATCH_VERIFICATION__: command === 'serve' && mode === 'verification' },
  server: command === 'serve' && !isPreview && mode === 'login' ? { proxy: loginProxy } : {},
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        match: fileURLToPath(new URL('./match.html', import.meta.url)),
      },
    },
  },
}));
