import type { EventName, EventPayload } from '../../types/events.js'
import type { PublishResult } from './event-registry.js'
import { RPCError } from '../errors.js'

export interface EventPublisherHost {
  publish(event: string, data: unknown, target?: number, except?: number): PublishResult
  encodeEvent(data: unknown): unknown
}

const publisherKey = Symbol.for('electron-main-rpc:event-publisher')
const store = globalThis as typeof globalThis & { [publisherKey]?: EventPublisherHost }

export function setEventPublisher(publisher: EventPublisherHost | undefined): void {
  if (publisher) store[publisherKey] = publisher
  else delete store[publisherKey]
}

export function publish<K extends EventName>(event: K, data: EventPayload<K>): PublishResult {
  return publisher().publish(event, publisher().encodeEvent(data))
}

export function publishTo<K extends EventName>(windowId: number, event: K, data: EventPayload<K>): PublishResult {
  return publisher().publish(event, publisher().encodeEvent(data), windowId)
}

export function publishExcept<K extends EventName>(windowId: number, event: K, data: EventPayload<K>): PublishResult {
  return publisher().publish(event, publisher().encodeEvent(data), undefined, windowId)
}

function publisher(): EventPublisherHost {
  const active = store[publisherKey]
  if (!active) throw new RPCError('RPC Main Dispatcher has not been initialized by the electron-vite plugin', 'RPC_NOT_INITIALIZED')
  return active
}
