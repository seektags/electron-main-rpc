import type { RPCReference } from '../../types/rpc.js'
import { assertRPC } from '../errors.js'
import { createId } from '../id.js'

export interface FunctionEntry {
  id: string
  fn: (...args: any[]) => any
  owner: string
  createdAt: number
}

export class FunctionRegistry {
  private readonly entries = new Map<string, FunctionEntry>()
  private readonly identities = new WeakMap<Function, Map<string, string>>()

  constructor(private readonly side: 'main' | 'renderer') {}

  register(fn: (...args: any[]) => any, owner: string): RPCReference {
    let owners = this.identities.get(fn)
    if (!owners) {
      owners = new Map()
      this.identities.set(fn, owners)
    }
    const existing = owners.get(owner)
    if (existing && this.entries.has(existing)) {
      return { __rpc_reference__: true, id: existing, kind: 'function', owner: this.side }
    }
    const id = createId('function')
    this.entries.set(id, { id, fn, owner, createdAt: Date.now() })
    owners.set(owner, id)
    return { __rpc_reference__: true, id, kind: 'function', owner: this.side }
  }

  resolve(id: string, owner: string): (...args: any[]) => any {
    const entry = this.entries.get(id)
    assertRPC(entry, `Remote function does not exist or was released: ${id}`, 'FUNCTION_NOT_FOUND')
    assertRPC(entry.owner === owner, `Remote function ${id} belongs to another renderer`, 'FUNCTION_ACCESS_DENIED')
    return entry.fn
  }

  release(id: string, owner: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    assertRPC(entry.owner === owner, `Remote function ${id} belongs to another renderer`, 'FUNCTION_ACCESS_DENIED')
    this.entries.delete(id)
    const owners = this.identities.get(entry.fn)
    owners?.delete(owner)
    if (owners?.size === 0) this.identities.delete(entry.fn)
  }

  cleanup(owner: string): number {
    let count = 0
    for (const entry of [...this.entries.values()]) {
      if (entry.owner === owner) {
        this.release(entry.id, owner)
        count++
      }
    }
    return count
  }

  size(owner?: string): number {
    if (owner === undefined) return this.entries.size
    return [...this.entries.values()].filter(entry => entry.owner === owner).length
  }
}
