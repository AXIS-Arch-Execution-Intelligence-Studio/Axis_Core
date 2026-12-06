import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const shim = (name: string) => fileURLToPath(new URL(`./src/shims/${name}.ts`, import.meta.url))

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const browser = mode !== 'test' // tests run in Node, where the real modules exist
  return {
    plugins: [react(), tailwindcss()],
    // @slack/web-api is written for Node; these stand-ins cover what its ordinary API calls touch
    resolve: browser
      ? {
          alias: {
            'node:querystring': shim('querystring'),
            'node:util': shim('util'),
            'node:path': shim('path'),
            'node:os': shim('os'),
            'node:zlib': shim('zlib'),
            'node:fs': shim('empty'),
            'node:stream': shim('empty'),
          },
        }
      : {},
    server: {
      proxy: {
        // Slack's Web API does not answer browser (CORS) requests, so development goes through this proxy
        '/slack-api': { target: 'https://slack.com', changeOrigin: true, rewrite: (path: string) => path.replace(/^\/slack-api/, '/api') },
      },
    },
    test: { environment: 'node', include: ['src/**/*.test.ts', 'dev-oauth/**/*.test.mjs'] },
  }
})
