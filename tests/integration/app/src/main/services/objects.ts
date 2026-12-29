export class ItemManager {
  private items = new Map<number, string>()
  add(id: number, name: string) { this.items.set(id, name); return true }
  get(id: number) { return this.items.get(id) }
  get count() { return this.items.size }
}

class BaseEntity { get inherited() { return 'yes' } }
class User extends BaseEntity {
  name = 'Tom'
  age = 20
  private token = 'secret'
  address = { city: 'Singapore' }
  private _label = 'user'
  get label() { return this._label }
  set label(value: string) { this._label = value }
}

export class RemoteCounter {
  value: number
  private secret = 'hidden'
  constructor(initial = 0) { this.value = initial }
  increment() { this.value++; return this.value }
}

const shared = new ItemManager()
export function createItemManager() { return new ItemManager() }
export function createUser() { return new User() }
export function getShared() { return shared }
export function releaseAndReuse(value: { release(): void }) { value.release() }
