export class ProxyCache<T extends object> {
  private readonly values = new Map<string, WeakRef<T>>()
  private readonly finalizer = new FinalizationRegistry<string>(id => {
    if (!this.values.get(id)?.deref()) this.values.delete(id)
  })

  get(id: string): T | undefined {
    return this.values.get(id)?.deref()
  }

  set(id: string, value: T): T {
    const existing = this.get(id)
    if (existing) return existing
    this.values.set(id, new WeakRef(value))
    this.finalizer.register(value, id)
    return value
  }

  delete(id: string): void {
    this.values.delete(id)
  }
}
