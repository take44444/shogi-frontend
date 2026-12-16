import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig(({ command, mode }) => ({
  define: { __MATCH_VERIFICATION__: command === 'serve' && mode === 'verification' },
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        match: fileURLToPath(new URL('./match.html', import.meta.url)),
      },
    },
  },
}));
