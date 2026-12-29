declare const remoteClassBrand: unique symbol

/** Internal type-level marker added to generated Main class aliases. */
export interface RemoteClassMarker {
  readonly [remoteClassBrand]: true
}

export interface RPCReference {
  readonly __rpc_reference__: true
  readonly id: string
  readonly kind: 'function' | 'object'
  readonly owner: 'main' | 'renderer'
}

type Primitive = string | number | boolean | bigint | null | undefined | symbol
type StructuredCloneLeaf = Date | RegExp | Error | ArrayBuffer | ArrayBufferView | Map<any, any> | ReadonlyMap<any, any> | Set<any> | ReadonlySet<any>
type AnyFunction = (...args: any[]) => any
type PublicKeys<T> = Exclude<keyof T, symbol | '$set' | '$has' | '$keys' | '$release' | '$ref'>
type MethodKeys<T> = {
  [K in PublicKeys<T>]: T[K] extends AnyFunction ? K : never
}[PublicKeys<T>]
type PropertyKeys<T> = Exclude<PublicKeys<T>, MethodKeys<T>>

export type AsyncRemote<T> = Promise<RemoteValue<Awaited<T>>>

/**
 * Converts a Main function to its asynchronous Renderer signature. Generated
 * declarations transform signatures directly when generics/overloads matter.
 */
export type RemoteFunction<T extends AnyFunction, TResult = AsyncRemote<ReturnType<T>>> =
  T extends (...args: infer A) => any ? (...args: A) => TResult : never

export type RemoteObject<T extends object> = {
  [K in MethodKeys<T>]: RemoteFunction<Extract<T[K], AnyFunction>>
} & {
  [K in PropertyKeys<T>]: RemoteProperty<T[K]>
} & RemoteObjectControls<T>

export type RemoteProperty<T> = T extends AnyFunction
  ? RemoteFunction<T>
  : T extends object
    ? RemoteObject<T> & Promise<RemoteObject<T>>
    : Promise<T>

/** Values that are plain structured-clone data retain their synchronous shape. */
export type RemoteValue<T> = T extends Primitive
  ? T
  : T extends StructuredCloneLeaf
    ? T
    : T extends RemoteClassMarker
      ? RemoteObject<T>
    : T extends AnyFunction
      ? RemoteFunction<T>
      : T extends ReadonlyArray<infer U>
        ? RemoteValue<U>[]
        : T extends object
          ? HasFunction<T> extends true
            ? RemoteObject<T>
            : T
          : T

type HasFunction<T> = T extends AnyFunction
  ? true
  : T extends object
    ? true extends { [K in keyof T]: T[K] extends AnyFunction ? true : never }[keyof T]
      ? true
      : false
    : false

export interface RemoteObjectControls<T extends object> {
  $set<K extends PropertyKeys<T>>(key: K, value: T[K]): Promise<void>
  $has(key: PropertyKeys<T> | MethodKeys<T>): Promise<boolean>
  $keys(): Promise<string[]>
  $release(): Promise<void>
  readonly $ref: RPCReference
}

export type RemoteConstructor<T extends abstract new (...args: any[]) => any> =
  new (...args: ConstructorParameters<T>) => RemoteObject<InstanceType<T>>

export interface Unsubscribe {
  (): Promise<void>
  /** Resolves when Main has acknowledged the subscription. */
  readonly ready: Promise<void>
}
