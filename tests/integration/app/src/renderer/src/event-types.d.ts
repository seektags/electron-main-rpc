export {}

declare global {
  interface ElectronRPCEvents {
    'integration:event': { value: number }
  }
}
