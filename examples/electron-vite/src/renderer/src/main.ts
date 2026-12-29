import { getManager, updateItem } from '@main/services/item'
import { createHandler, execute } from '@main/services/task'
import { subscribe } from 'electron-main-rpc/events'

const output = document.querySelector<HTMLPreElement>('#output')!
const button = document.querySelector<HTMLButtonElement>('#run')!

button.addEventListener('click', async () => {
  button.disabled = true
  const lines: string[] = []
  const unsubscribe = subscribe('item:updated', item => {
    lines.push(`事件：${item.id} / ${item.name}`)
    output.textContent = lines.join('\n')
  })

  try {
    await unsubscribe.ready
    const manager = await getManager()
    await updateItem(1, 'Item A')
    lines.push(`条目数量：${await manager.count}`)

    const result = await execute(async value => value + 50)
    lines.push(`双向回调结果：${result}`)

    const handler = await createHandler()
    lines.push(`Main 返回函数：${await handler(10)}`)
    output.textContent = lines.join('\n')
  } catch (error) {
    output.textContent = `RPC 失败：${String(error)}`
  } finally {
    await unsubscribe()
    button.disabled = false
  }
})
