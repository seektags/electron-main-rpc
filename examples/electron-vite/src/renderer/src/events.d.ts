declare global {
  interface ElectronRPCEvents {
    'item:updated': { id: number; name: string }
  }
}

export {}
