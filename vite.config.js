import { defineConfig } from 'vite';

export default defineConfig({
  build: { rollupOptions: { input: { match: 'index.html', review: 'review.html', room: 'room.html', intro: 'intro.html' } } },
});
