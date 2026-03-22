import { defineConfig } from 'vite'
import path from 'node:path'
import electron from 'vite-plugin-electron/simple'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
// esbuild plugin to shim Node's crypto for browser-incompatible deps (bcryptjs)
const nodeCryptoShim = {
  name: 'node-crypto-shim',
  setup(build: any) {
    build.onResolve({ filter: /^crypto$/ }, () => ({
      path: path.join(__dirname, 'src/shims/crypto-shim.ts'),
    }))
  },
}

export default defineConfig({
  plugins: [
    react(),
    electron({
      main: {
        // Shortcut of `build.lib.entry`.
        entry: 'electron/main.ts',
      },
      preload: {
        // Shortcut of `build.rollupOptions.input`.
        // Preload scripts may contain Web assets, so use the `build.rollupOptions.input` instead `build.lib.entry`.
        input: path.join(__dirname, 'electron/preload.ts'),
      },
      // Ployfill the Electron and Node.js API for Renderer process.
      // If you want use Node.js in Renderer process, the `nodeIntegration` needs to be enabled in the Main process.
      // See 👉 https://github.com/electron-vite/vite-plugin-electron-renderer
      renderer: process.env.NODE_ENV === 'test'
        // https://github.com/electron-vite/vite-plugin-electron-renderer/issues/78#issuecomment-2053600808
        ? undefined
        : {},
    }),
  ],
  optimizeDeps: {
    esbuildOptions: {
      define: { global: 'globalThis' },
      plugins: [nodeCryptoShim],
    },
  },
  resolve: {
    alias: {
      crypto: path.join(__dirname, 'src/shims/crypto-shim.ts'),
    },
  },
})
