import { defineConfig } from 'electron-vite'
import { electronRPC } from 'electron-main-rpc'

const options = {
  services: 'src/main/services',
  importPrefix: '@main/services',
  debug: false,
  timeout: 5000
}

export default defineConfig({
  main: { plugins: [electronRPC(options)] },
  preload: { plugins: [electronRPC(options)] },
  renderer: { plugins: [electronRPC(options)] }
})
