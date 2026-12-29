import { defineConfig } from 'electron-vite'
import { electronRPC } from 'electron-main-rpc'

const options = {
  services: 'src/main/services',
  importPrefix: '@main/services'
}

// electron-vite 5 reads plugins separately for each build target.
export default defineConfig({
  main: { plugins: [electronRPC(options)] },
  preload: { plugins: [electronRPC(options)] },
  renderer: { plugins: [electronRPC(options)] }
})
