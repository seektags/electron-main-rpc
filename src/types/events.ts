declare global {
  /** Application-wide event map; augment with declaration merging. */
  interface ElectronRPCEvents {}
}

/** Augment ElectronRPCEvents globally to enable strict event checking. */
export interface AppEvents extends ElectronRPCEvents {}

export type EventName = keyof AppEvents extends never
  ? string
  : Extract<keyof AppEvents, string>

export type EventPayload<K extends EventName> = K extends keyof AppEvents
  ? AppEvents[K]
  : unknown

export type EventListener<K extends EventName> = (data: EventPayload<K>) => void
