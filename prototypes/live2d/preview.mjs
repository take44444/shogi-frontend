import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const prefix = '/prototypes/live2d/';
const server = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)),
  server: { host: '127.0.0.1', port: 5179, strictPort: true },
  plugins: [{
    name: 'miara-preview',
    transformIndexHtml(html, { path }) {
      if (path !== '/index.html' && path !== '/') return html;
      return [
        ...['live2dcubismcore-05.min.js', 'pixi.min.js', 'cubism4.min.js'].map(file => ({
          tag: 'script', attrs: { src: `${prefix}local/vendor/${file}` }, injectTo: 'head-prepend',
        })),
        { tag: 'script', attrs: { type: 'module', src: `${prefix}miara.js` } },
      ];
    },
  }],
});

await server.listen();
server.printUrls();
