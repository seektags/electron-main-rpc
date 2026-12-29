import { publish } from 'electron-main-rpc'

export class ItemManager {
  private items = new Map<number, string>()

  add(id: number, name: string) {
    this.items.set(id, name)
    return true
  }

  get(id: number) {
    return this.items.get(id)
  }

  get count() {
    return this.items.size
  }
}

const manager = new ItemManager()

export function getManager() {
  return manager
}

export function updateItem(id: number, name: string) {
  manager.add(id, name)
  const item = { id, name }
  publish('item:updated', item)
  return item
}
