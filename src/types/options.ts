export interface ElectronRPCOptions {
  /** Service directory, resolved from the application project root. */
  services: string
  /** Renderer import prefix. @default '@main/services' */
  importPrefix?: string
  /** Fixed IPC channel prefix. @default 'electron-main-rpc' */
  channelPrefix?: string
  /** Generate renderer declarations and source maps. @default true */
  types?: boolean
  /** Default: recursive TypeScript and JavaScript modules. */
  include?: string[]
  /** Default: test and spec modules are excluded. */
  exclude?: string[]
  /** @default false */
  debug?: boolean
  /** Request and callback timeout in milliseconds. @default 30000 */
  timeout?: number
}

export interface ResolvedElectronRPCOptions extends ElectronRPCOptions {
  importPrefix: string
  channelPrefix: string
  types: boolean
  include: string[]
  exclude: string[]
  debug: boolean
  timeout: number
}
