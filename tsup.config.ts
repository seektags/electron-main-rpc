import { defineConfig } from 'tsup'

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/events.ts',
    'src/types.ts',
    'src/runtime/main.ts',
    'src/runtime/preload.ts',
    'src/runtime/renderer.ts'
  ],
  format: ['esm', 'cjs'],
  dts: true,
  splitting: false,
  sourcemap: true,
  clean: true,
  outDir: 'dist',
  external: ['electron', 'electron-vite', 'vite'],
  outExtension({ format }) {
    return { js: format === 'cjs' ? '.cjs' : '.js' }
  }
})
