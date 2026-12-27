import {defineConfig, loadEnv, type ProxyOptions} from 'vite'
import react from '@vitejs/plugin-react'
import wasm from 'vite-plugin-wasm'
import topLevelAwait from 'vite-plugin-top-level-await'

function httpProxy(target: string, message: string): ProxyOptions {
  return {
    target,
    // 保留浏览器的 Host，与 Origin 一致。转发引擎请求时也要保留完整路径。
    changeOrigin: false,
    configure(proxy) {
      proxy.on('proxyRes', (response, request) => {
        if (request.url?.startsWith('/engine/')) {
          // 上游连接由代理独立关闭，浏览器连接沿用客户端自己的持久连接策略。
          delete response.headers.connection;
          delete response.headers['keep-alive'];
        }
      });
      proxy.on('error', (_error, _request, response) => {
        if (!response || !('writeHead' in response) || response.headersSent || response.writableEnded) return;
        response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ code: 503, message, data: null }));
      });
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || 'http://localhost:8080'
  const engineProxyTarget = env.VITE_ENGINE_PROXY_TARGET || 'http://127.0.0.1:8001'

  return {
    plugins: [
      wasm(),
      topLevelAwait(),
      react(),
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom', 'react-router-dom'],
            'ui-vendor': ['framer-motion', 'lucide-react'],
            'syntax-highlighter': ['react-syntax-highlighter'],
          },
        },
      },
    },
    server: {
      host: mode === 'experiment' ? '127.0.0.1' : '0.0.0.0',
      port: 5173,
      proxy: mode === 'experiment' ? {
        '/engine/': httpProxy(engineProxyTarget, '无法连接实验引擎，请确认引擎已启动后重试'),
      } : {
        '/ws': {
          target: apiProxyTarget,
          ws: true,
          changeOrigin: false,
        },
        '/api': httpProxy(apiProxyTarget, '无法连接后端服务，请确认后端已启动后重试'),
        '/engine/': httpProxy(engineProxyTarget, '无法连接实验引擎，请确认引擎已启动后重试'),
      },
      // 忽略 @ricky0123/vad-web 的 sourcemap 警告
      sourcemapIgnoreList: (relativeSourcePath) => {
        return relativeSourcePath.includes('node_modules/.pnpm/@ricky0123+vad-web');
      },
    },
    optimizeDeps: {
      // No need to optimize vad-web since we load it via script tag
    },
  }
});
