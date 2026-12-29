import type { RPCErrorData } from './protocol.js'

export class RPCError extends Error {
  readonly code?: string

  constructor(message: string, code = 'RPC_ERROR', options?: ErrorOptions) {
    super(message, options)
    this.name = 'RPCError'
    this.code = code
  }

  static from(data: RPCErrorData): RPCError {
    const error = new RPCError(data.message, data.code ?? 'RPC_ERROR')
    error.name = data.name
    if (data.stack) error.stack = data.stack
    return error
  }
}

export function toRPCError(error: unknown, fallbackCode = 'RPC_ERROR'): RPCErrorData {
  if (error instanceof Error) {
    const code = 'code' in error && typeof error.code === 'string' ? error.code : fallbackCode
    return {
      name: error.name,
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
      code
    }
  }
  return { name: 'Error', message: String(error), code: fallbackCode }
}

export function assertRPC(condition: unknown, message: string, code: string): asserts condition {
  if (!condition) throw new RPCError(message, code)
}
