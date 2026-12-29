import type { MainTransport } from '../protocol.js'

export interface PublishResult {
  sent: number
  failed: number
}

export class EventRegistry {
  private readonly subscriptions = new Map<string, Map<number, number>>()

  constructor(
    private readonly transport: Pick<MainTransport, 'send'>,
    private readonly onSendError: (error: unknown) => void = error => console.error('[electron-main-rpc] event delivery failed', error)
  ) {}

  subscribe(event: string, webContentsId: number): void {
    let windows = this.subscriptions.get(event)
    if (!windows) {
      windows = new Map()
      this.subscriptions.set(event, windows)
    }
    windows.set(webContentsId, (windows.get(webContentsId) ?? 0) + 1)
  }

  unsubscribe(event: string, webContentsId: number): void {
    const windows = this.subscriptions.get(event)
    if (!windows) return
    const count = windows.get(webContentsId) ?? 0
    if (count <= 1) windows.delete(webContentsId)
    else windows.set(webContentsId, count - 1)
    if (windows.size === 0) this.subscriptions.delete(event)
  }

  publish(event: string, data: unknown, target?: number, except?: number): PublishResult {
    const windows = this.subscriptions.get(event)
    if (!windows) return { sent: 0, failed: 0 }
    const result = { sent: 0, failed: 0 }
    for (const id of [...windows.keys()]) {
      if (target !== undefined && id !== target) continue
      if (except !== undefined && id === except) continue
      try {
        this.transport.send(id, { kind: 'event', event, data })
        result.sent++
      } catch (error) {
        result.failed++
        try { this.onSendError(error) } catch { /* listener errors are isolated */ }
      }
    }
    return result
  }

  cleanup(webContentsId: number): number {
    let count = 0
    for (const [event, windows] of this.subscriptions) {
      if (windows.delete(webContentsId)) count++
      if (windows.size === 0) this.subscriptions.delete(event)
    }
    return count
  }

  count(event?: string, webContentsId?: number): number {
    if (event !== undefined) {
      const windows = this.subscriptions.get(event)
      if (webContentsId !== undefined) return windows?.has(webContentsId) ? 1 : 0
      return windows?.size ?? 0
    }
    return this.subscriptions.size
  }
}
