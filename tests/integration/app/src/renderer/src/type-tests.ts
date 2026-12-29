import { identity, overloaded, getData, structured } from '@main/services/basic'
import { execute } from '@main/services/callbacks'
import { createUser, ItemManager } from '@main/services/objects'
import { subscribe } from 'electron-main-rpc/events'

export async function typeTests() {
  const text: string = await identity('x')
  const number: number = await overloaded(1)
  const item = await getData(1)
  const id: number = item.id
  const structuredData = await structured()
  const clonedDate: Date = structuredData.date
  const clonedValue: number | undefined = structuredData.map.get('answer')
  const callbackResult: number = await execute(async value => value.toString().length)
  const user = await createUser()
  const name: string = await user.name
  const city: string = await user.address.city
  await user.$set('name', 'typed')
  const manager = new ItemManager()
  const added: boolean = await manager.add(1, 'A')
  subscribe('integration:event', event => { const value: number = event.value; void value })
  // @ts-expect-error unknown event names are rejected
  subscribe('integration:unknown', () => {})
  // @ts-expect-error private class fields are not visible
  void user.token
  return { text, number, id, clonedDate, clonedValue, callbackResult, name, city, added }
}
