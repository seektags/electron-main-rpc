# Electron Main RPC
## 产品需求与技术实现规范（PRD）

**项目名称：** `electron-main-rpc`

**项目类型：** 独立 npm 开源库

**主要技术栈：** TypeScript、Electron、Vite、electron-vite、Node.js

**核心定位：** Electron 跨进程透明对象与函数调用系统，同时提供 Main 事件发布订阅能力。

---

# 1. 项目背景与核心目标

Electron 的 Main Process 与 Renderer Process 运行在不同的进程和 JavaScript 执行环境中。

传统 Electron 开发中，Renderer 调用 Main 功能需要：

1. Main 使用 `ipcMain.handle()` 注册 IPC Handler。
2. Preload 使用 `contextBridge.exposeInMainWorld()` 暴露通信接口。
3. Renderer 通过 `window.xxx` 调用 Preload 暴露的接口。
4. 开发者手动维护 IPC Channel、参数类型、返回值类型和调用接口之间的映射关系。

传统方式存在以下问题：

- 开发者需要了解 IPC 通信细节。
- Main、Preload、Renderer 需要分别编写代码。
- 服务注册和 IPC Channel 管理增加维护成本。
- Renderer 代码与 `window` 全局对象产生耦合。
- Main 服务的调用方式与普通模块不一致。
- 函数回调、对象实例、事件订阅等跨进程能力需要额外实现。
- TypeScript 类型定义需要额外维护。

本项目需要解决的不仅仅是 IPC 调用封装，而是实现一套完整的跨进程透明调用机制。

## 1.1 最终目标

**Renderer 调用 Main 中的函数、对象和实例时，应该尽可能与调用本地 JavaScript 模块保持相同的开发体验。**

开发者不应该因为函数位于 Main Process，就需要学习一套新的 API 或者改变原有的业务代码组织方式。

必须支持：

- 远程函数调用。
- 函数作为参数传递。
- 函数作为返回值传递。
- 函数回调及异步回调。
- Class 实例跨进程代理。
- 远程对象属性读取和修改。
- 远程对象方法调用。
- 嵌套对象和对象引用。
- 多个 Renderer 窗口同时访问 Main 对象。
- Main 事件发布订阅。
- 自动生成 IPC Dispatcher。
- 自动生成 Preload Bridge。
- 自动生成 Renderer Proxy。
- TypeScript 类型推导。
- 业务 `src` 目录零生成文件、零生成目录。
- 编辑器实现导航直达 Main 真实服务源码，不停留在生成声明。

同时，所有跨进程通信实现细节必须由插件自动完成。

---

# 2. 核心使用体验

## 2.1 唯一初始化配置

开发者只需要在 `electron.vite.config.ts` 中配置一次插件。

```typescript
import { defineConfig } from 'electron-vite'
import { electronRPC } from 'electron-main-rpc'

export default defineConfig({
  plugins: [
    electronRPC({
      services: 'src/main/services',
      importPrefix: '@main/services'
    })
  ]
})
```

以上是 RPC 系统唯一要求开发者主动编写的初始化配置。

禁止要求开发者额外编写：

```typescript
registerMainRpc()
```

```typescript
exposePreloadRpc()
```

```typescript
registerService()
```

```typescript
window.services
```

也不能要求开发者在 Main、Preload 中分别导入 RPC 初始化模块。

插件必须自动完成：

- 服务扫描。
- Main Dispatcher 生成。
- Preload Bridge 生成。
- Renderer Proxy 生成。
- IPC 注册。
- 函数代理。
- 对象代理。
- 回调函数管理。
- 远程对象生命周期管理。
- 事件发布订阅基础设施。

## 2.2 普通函数调用

Main：

```typescript
// src/main/services/database.ts

export async function query(
  sql: string,
  params?: unknown[]
) {
  return {
    rows: [],
    count: 0
  }
}

export function getVersion() {
  return '1.0.0'
}
```

Renderer：

```typescript
import {
  query,
  getVersion
} from '@main/services/database'

const result = await query(
  'SELECT * FROM items',
  []
)

const version = await getVersion()
```

Renderer 不需要知道函数位于 Main Process。

同步函数和异步函数统一采用 Promise 形式返回。

## 2.3 函数作为参数传递

必须支持将 Renderer 中定义的函数传递给 Main。

Main：

```typescript
export async function execute(
  callback: (value: string) => void
) {
  callback('Hello')
}
```

Renderer：

```typescript
import { execute } from '@main/services/task'

await execute((value) => {
  console.log(value)
})
```

必须能够正常执行 Renderer 传递的回调函数。

还必须支持：

- 多个回调参数。
- 嵌套回调。
- 异步回调。
- 回调返回值。
- Main 等待 Renderer 回调执行完成。
- 回调异常向调用方传播。
- 回调生命周期管理。

例如：

```typescript
export async function execute(
  callback: (value: number) => Promise<number>
) {
  const result = await callback(100)

  return result * 2
}
```

Renderer：

```typescript
const result = await execute(async (value) => {
  return value + 50
})

console.log(result) // 300
```

**回调函数必须是真正可以双向调用的远程函数代理，而不是简单地将函数转换成字符串或 JSON。**

## 2.4 函数作为返回值传递

必须支持 Main 返回函数给 Renderer。

Main：

```typescript
export function createCounter(initial = 0) {
  let count = initial

  return {
    increment() {
      count++
      return count
    }
  }
}
```

Renderer：

```typescript
const counter = await createCounter(10)

console.log(await counter.increment())
console.log(await counter.increment())
```

这里返回的对象及其方法必须保持在 Main 进程中执行。

不能因为返回对象而将 Main 的实现代码或内部状态复制到 Renderer。

对于直接返回函数的情况，也必须支持：

```typescript
export function createHandler() {
  return (value: number) => value * 2
}
```

Renderer：

```typescript
const handler = await createHandler()

const result = await handler(10)
```

## 2.5 Class 实例跨进程代理

Class 实例必须属于第一阶段核心能力。

Main：

```typescript
class ItemManager {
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

export function createItemManager() {
  return new ItemManager()
}
```

Renderer：

```typescript
import {
  createItemManager
} from '@main/services/item'

const manager = await createItemManager()

await manager.add(1, 'Item A')

const item = await manager.get(1)

const count = await manager.count
```

要求：

- Class 实例始终保留在 Main 进程。
- Renderer 获得的是远程实例代理。
- 方法调用在 Main 执行。
- 对象内部状态不能被复制到 Renderer。
- 私有属性不能因为代理而泄露。
- 支持继承的公开方法。
- 支持 Getter 和 Setter。
- 支持嵌套对象。
- 同一个远程对象需要保持稳定的引用标识。
- 多次传递同一个实例时，应尽可能保持远程引用身份一致。
- 支持实例释放和生命周期管理。

不能要求开发者将 Class 改写成普通函数才能使用 RPC。

## 2.6 远程对象属性访问

必须支持远程对象属性读取和修改。

Main：

```typescript
class User {
  name = 'Tom'

  age = 20

  address = {
    city: 'Singapore'
  }
}

export function createUser() {
  return new User()
}
```

Renderer：

```typescript
const user = await createUser()

const name = await user.name

await user.$set('name', 'Jack')

const city = await user.address.city

await user.address.$set('city', 'Tokyo')
```

属性操作必须在 Main 进程实际执行。

需要支持：

- 属性读取。
- 属性修改。
- Getter。
- Setter。
- 嵌套对象。
- 嵌套对象属性修改。
- 属性是否存在的查询。
- 必要的对象枚举。
- 远程方法调用。

由于跨进程通信是异步的，远程属性读取必须采用异步结果语义。属性修改必须提供可等待的完成确认，不能使用不可靠的静默异步 Setter。

可以通过 Proxy 提供自然的属性访问体验，并使用内部保留方法处理必须明确确认的远程属性操作。

不得将远程属性操作伪装成同步本地操作。

## 2.7 任意对象的远程代理

不能将远程对象能力局限于某个特定的业务 Class。

必须支持：

- 普通对象。
- 嵌套对象。
- Class 实例。
- 对象内部的函数。
- 对象内部的其他对象。
- 函数返回的对象。
- 对象方法返回的对象。
- 对象之间的引用关系。

对象可以根据类型和传输方式采用两种策略：

**数据对象：**

对于适合结构化克隆的普通数据对象，优先采用值传递。

**远程对象：**

对于需要保留 Main 端状态、方法或对象身份的对象，采用远程引用代理。

对于无法可靠传输或代理的 Electron 原生对象、Node.js 原生对象和其他带有特殊内部状态的对象，必须通过专门适配器定义允许的操作，不能假设任意对象都能直接使用通用 Proxy 完整代理。

---

# 3. 第一阶段功能范围

本项目第一阶段必须实现以下能力，不得将其作为后续扩展项目。

| 功能 | 第一阶段 |
|---|---|
| 普通函数远程调用 | 必须 |
| 同步函数统一 Promise | 必须 |
| 异步函数调用 | 必须 |
| 函数作为参数 | 必须 |
| 函数作为返回值 | 必须 |
| 同步回调 | 必须 |
| 异步回调 | 必须 |
| 回调返回值 | 必须 |
| 回调异常传播 | 必须 |
| Class 实例远程代理 | 必须 |
| 远程对象方法调用 | 必须 |
| 远程属性读取 | 必须 |
| 远程属性修改 | 必须 |
| Getter / Setter | 必须 |
| 嵌套对象代理 | 必须 |
| 对象引用身份管理 | 必须 |
| 对象生命周期管理 | 必须 |
| Main 事件发布订阅 | 必须 |
| 多 Renderer 订阅 | 必须 |
| 事件取消订阅 | 必须 |
| TypeScript 类型推导 | 必须 |
| 自动 Main Dispatcher | 必须 |
| 自动 Preload Bridge | 必须 |
| 自动 Renderer Proxy | 必须 |

第一阶段不要求：

- Main 与 Renderer 之间的同步阻塞式 RPC。
- DOM 元素跨进程代理。
- Electron 原生对象的无差别通用代理。
- 任意 Node.js 原生资源的自动代理。
- 自动代理所有第三方库内部对象的全部行为。
- 跨进程共享 JavaScript 执行环境。

这些边界必须在实现和文档中明确，不能通过牺牲稳定性和安全性实现表面上的透明调用。

---

# 4. 调用语义与透明性要求

## 4.1 基本原则

本项目追求的是：

**调用语法尽可能一致，跨进程执行语义必须明确。**

例如：

本地函数：

```typescript
const result = await localFunction(1)
```

Main 函数：

```typescript
const result = await remoteFunction(1)
```

两者使用相同的函数调用语法。

不能要求开发者改写为：

```typescript
rpc.call('service', 'method', [1])
```

不能要求开发者通过：

```typescript
window.services.database.query()
```

访问 Main。

## 4.2 异步边界

由于 Renderer 和 Main 不共享 JavaScript 执行环境，跨进程调用必须经过消息传递。

因此：

- 所有远程函数调用返回 Promise。
- 远程 Getter 返回可等待的结果。
- 远程 Setter 必须提供可等待的确认方式。
- 回调函数调用采用异步 RPC。
- 远程对象方法调用返回 Promise。
- 不允许提供同步阻塞式远程调用作为默认方案。

不得为了追求语法上的完全一致而引入 `sendSync`、阻塞式 IPC 或其他影响 Electron 事件循环的实现。

## 4.3 this 与对象方法

必须正确处理对象方法的 `this`。

例如：

```typescript
class Counter {
  value = 0

  increment() {
    this.value++
    return this.value
  }
}
```

Renderer：

```typescript
const counter = await createCounter()

await counter.increment()
```

调用时必须保证 `this` 指向 Main 中对应的真实对象。

不能将对象方法提取出来后丢失原始实例上下文。

## 4.4 函数身份与回调管理

必须建立跨进程函数引用管理机制。

每个远程函数引用需要具有唯一标识。

至少支持：

- Renderer 函数注册。
- Main 函数注册。
- 双向函数调用。
- 函数返回值。
- 回调异常。
- 函数释放。
- 重复回调引用识别。
- 回调超时处理。
- 窗口关闭后的回调清理。

不能每次传递函数时都无条件创建无法释放的新引用。

---

# 5. Main 事件发布订阅

发布订阅是第一阶段核心功能。

除了 RPC 函数调用，Renderer 还必须能够订阅 Main Process 发布的事件。

## 5.1 基本使用方式

Main：

```typescript
import { publish } from 'electron-main-rpc'

export async function updateItem(id: number) {
  const item = {
    id,
    name: 'Item A'
  }

  publish('item:updated', item)

  return item
}
```

Renderer：

```typescript
import {
  subscribe
} from 'electron-main-rpc/events'

const unsubscribe = subscribe(
  'item:updated',
  (item) => {
    console.log(item)
  }
)
```

取消订阅：

```typescript
unsubscribe()
```

也支持：

```typescript
unsubscribe()
```

在组件卸载、页面关闭等情况下释放订阅。

## 5.2 事件类型定义

必须支持 TypeScript 事件类型推导。

建议支持独立事件类型定义：

```typescript
export interface AppEvents {
  'item:updated': {
    id: number
    name: string
  }

  'booking:price-changed': {
    itemId: number
    price: number
  }

  'task:progress': {
    taskId: string
    progress: number
  }
}
```

Renderer：

```typescript
import {
  subscribe
} from 'electron-main-rpc/events'

subscribe('item:updated', (item) => {
  item.id
  item.name
})
```

必须能够自动推导事件名称及事件参数类型。

对于未定义事件名称，应在 TypeScript 检查阶段给出错误。

## 5.3 发布订阅能力

必须支持：

- 一个事件多个订阅者。
- 一个 Renderer 多个订阅者。
- 多个 Renderer 同时订阅同一个事件。
- 按窗口或订阅者隔离事件。
- 全局广播事件。
- 定向发送事件。
- 取消订阅。
- 页面关闭自动清理。
- 窗口关闭自动清理。
- 事件参数类型推导。
- 事件参数结构化克隆。
- 事件发送失败处理。
- 订阅和取消订阅的生命周期管理。

建议提供以下发送范围：

```typescript
publish('item:updated', data)
```

向所有已订阅的窗口广播。

```typescript
publishTo(windowId, 'item:updated', data)
```

向指定窗口发送。

```typescript
publishExcept(windowId, 'item:updated', data)
```

向除指定窗口外的其他订阅窗口发送。

以上接口均属于 RPC 库提供的 Main 端事件发布 API，不需要开发者手动注册 IPC Channel。

## 5.4 事件可靠性

默认采用实时事件通知，不承诺离线持久化。

必须明确：

- 窗口尚未订阅时，不保证收到历史事件。
- Renderer 已关闭时，不继续保留其订阅。
- 事件数据必须符合可传输的数据类型要求。
- 不允许因为一个窗口的订阅失败而影响其他窗口。
- 事件监听器异常必须隔离处理。

---

# 6. Vite 插件设计

## 6.1 插件 API

对外主要提供：

```typescript
import { electronRPC } from 'electron-main-rpc'
```

配置：

```typescript
electronRPC({
  services: 'src/main/services',
  importPrefix: '@main/services',
  channelPrefix: 'electron-main-rpc',
  types: true,
  debug: false
})
```

配置类型：

```typescript
export interface ElectronRPCOptions {
  services: string

  importPrefix?: string

  channelPrefix?: string

  types?: boolean

  include?: string[]

  exclude?: string[]

  debug?: boolean
}
```

默认值：

```typescript
{
  importPrefix: '@main/services',
  channelPrefix: 'electron-main-rpc',
  types: true,
  include: ['**/*.{ts,js,mts,mjs}'],
  exclude: ['**/*.test.*', '**/*.spec.*'],
  debug: false
}
```

不得引入必须由开发者手动注册服务、函数或对象的配置项。

## 6.2 必须采用构建期自动注入

插件必须识别 electron-vite 的不同构建目标：

```text
electron-main-rpc
          |
     Vite Plugin
          |
    构建目标识别
          |
  +-------+--------+
  |       |        |
 Main  Preload  Renderer
  |       |        |
服务扫描  Bridge   Import转换
  |       |        |
Dispatcher IPC   Remote Proxy
  |       |        |
  +-------+--------+
          |
       Electron IPC
```

## 6.3 Main 构建阶段

自动完成：

1. 扫描服务目录。
2. 递归识别服务模块。
3. 解析具名导出函数。
4. 建立服务元数据。
5. 识别需要支持的对象及函数代理。
6. 生成 Main Dispatcher。
7. 自动注册 IPC Handler。
8. 建立远程对象引用管理器。
9. 建立远程函数引用管理器。
10. 建立回调调用分发机制。
11. 建立事件发布管理器。
12. 自动注入 Main 入口。
13. 处理服务异常。
14. 校验服务白名单。
15. 管理远程对象及回调生命周期。

开发者不需要在 Main 入口编写任何 RPC 初始化代码。

## 6.4 Preload 构建阶段

自动生成安全 Bridge。

要求：

- 自动使用 `contextBridge`。
- 自动封装 `ipcRenderer.invoke()`。
- 自动封装事件消息接收。
- 自动处理回调反向调用。
- 自动处理请求 ID。
- 自动处理远程引用。
- 自动处理异常。
- 自动管理 Renderer 与 Main 的通信。
- 不暴露完整 `ipcRenderer`。
- 不暴露 Node.js 原生模块。
- 不要求用户修改 Preload 源代码。

如果项目没有可识别的 Preload 入口，必须明确报错。

不能静默降级为不安全的 Renderer 直接访问 IPC。

## 6.5 Renderer 构建阶段

自动完成：

- 识别 `importPrefix`。
- 将 Main 服务导入转换为虚拟模块。
- 生成远程函数代理。
- 生成远程对象代理。
- 生成函数回调代理。
- 生成远程函数返回代理。
- 自动处理对象引用。
- 自动处理 Promise。
- 自动处理错误传播。
- 自动处理事件订阅。
- 生成 TypeScript 类型声明。
- 将类型产物限制在 `node_modules` 的非业务缓存位置。
- 生成指向 Main 服务真实源码符号的声明映射。
- 保证 Go to Implementations 不落入生成声明文件。

Renderer 不能加载 Main 服务实现。

---

# 7. 服务模块规范

## 7.1 目录结构

```text
src/
├── main/
│   └── services/
│       ├── database.ts
│       ├── item.ts
│       ├── booking.ts
│       └── system/
│           ├── app.ts
│           └── file.ts
│
├── main/
│   └── events/
│       └── types.ts
│
├── preload/
│   └── index.ts
│
└── renderer/
    └── src/
        └── ...
```

服务目录必须支持递归扫描。

## 7.2 具名导出

支持：

```typescript
export function getVersion() {
  return app.getVersion()
}

export async function getUser(id: number) {
  return database.user.findUnique({
    where: { id }
  })
}
```

支持一个模块导出多个函数：

```typescript
export async function getItem(id: number) {}

export async function createItem(data: ItemInput) {}

export async function deleteItem(id: number) {}
```

## 7.3 Class 和对象导出

必须支持：

```typescript
export class ItemManager {
  private items = new Map()

  add(id: number, name: string) {
    this.items.set(id, name)
  }

  get(id: number) {
    return this.items.get(id)
  }
}
```

也支持：

```typescript
export function createManager() {
  return new ItemManager()
}
```

需要注意：

- Main 端对象必须保持真实实例。
- 不允许把实例内部状态直接复制给 Renderer。
- 通过远程引用 ID 定位对象。
- 必须验证对象引用的所属窗口和权限。
- 远程引用不能被当作任意 Main 模块加载入口。

## 7.4 服务白名单

默认只允许配置服务目录中明确导出的函数。

不得开放任意模块动态加载。

不得通过 RPC 访问未导出的内部变量或函数。

Class 实例的方法和属性必须受对象引用权限控制。

---

# 8. RPC 内部通信协议

建议统一采用请求、响应和事件三类消息。

## 8.1 请求协议

```typescript
interface RPCRequest {
  id: string

  type:
    | 'call'
    | 'callback'
    | 'object.get'
    | 'object.set'
    | 'object.call'
    | 'object.release'

  service?: string

  method?: string

  objectId?: string

  callbackId?: string

  args?: RPCValue[]
}
```

## 8.2 响应协议

```typescript
interface RPCResponse {
  id: string

  success: boolean

  data?: RPCValue

  error?: RPCError
}
```

## 8.3 远程引用协议

远程函数和对象不能直接使用 Electron IPC 的结构化克隆机制传递。

必须通过内部引用描述符传输：

```typescript
interface RPCReference {
  __rpc_reference__: true

  id: string

  kind: 'function' | 'object'

  owner: 'main' | 'renderer'
}
```

引用描述符只负责标识远程实体。

真正的对象和函数始终保留在所属进程中。

Renderer 和 Main 分别维护自己的引用表。

## 8.4 回调反向调用

当 Renderer 将函数传给 Main：

1. Renderer 为函数分配引用 ID。
2. 将引用描述符发送给 Main。
3. Main 创建远程函数代理。
4. Main 调用该代理时，生成回调请求。
5. Renderer 根据引用 ID 找到原始函数。
6. 执行函数。
7. 将执行结果返回 Main。
8. Main 恢复原始调用流程。

必须支持多层嵌套调用。

例如：

```text
Renderer
   |
   | execute(callback)
   v
Main
   |
   | callback()
   v
Renderer
   |
   | callback 内部再次调用 Main 函数
   v
Main
   |
   | 返回结果
   v
Renderer
```

必须避免：

- 回调 ID 冲突。
- 无限制创建函数代理。
- 回调释放后仍然调用。
- 多窗口之间错误共享回调。
- 回调异常导致 RPC 通道失效。
- 双向回调等待造成无法恢复的死锁。

## 8.5 对象引用管理

Main 必须维护远程对象注册表。

建议包含：

```typescript
interface RemoteObjectEntry {
  id: string

  instance: object

  ownerWebContentsId: number

  refCount: number

  createdAt: number
}
```

必须支持：

- 对象注册。
- 对象查找。
- 对象方法执行。
- 对象属性读取。
- 对象属性修改。
- 对象释放。
- 引用计数。
- 窗口关闭清理。
- 无效对象引用检查。
- 对象访问权限验证。

对象引用必须具备明确的生命周期。

不能无限期将所有创建过的对象保留在 Main 内存中。

---

# 9. 数据传输与序列化

优先采用 Electron 原生结构化克隆机制。

不允许默认使用 JSON.stringify 传递所有数据。

## 9.1 普通数据

必须支持：

- string。
- number。
- boolean。
- null。
- undefined。
- 普通对象。
- 数组。
- Date。
- ArrayBuffer。
- TypedArray。
- Map。
- Set。

## 9.2 特殊数据

对于以下类型必须明确处理：

- Function。
- Promise。
- Symbol。
- WeakMap。
- WeakSet。
- Error。
- Class 实例。
- Node.js 原生对象。
- Electron 原生对象。
- Stream。
- 循环引用对象。

函数和需要保留实例状态的对象通过远程引用代理处理。

不支持的原生对象必须明确报错，不能静默转换成不完整对象。

## 9.3 传输异常

当对象无法传输时：

- Main 端捕获异常。
- 返回可读 RPC 错误。
- Renderer 能够正常捕获错误。
- 不影响其他 RPC 请求。
- 不导致事件订阅系统失效。

---

# 10. TypeScript 类型系统

类型系统必须覆盖完整的远程调用能力。

不能只支持普通函数签名。

## 10.1 函数类型

```typescript
export async function getItem(
  id: number
): Promise<Item | null>
```

Renderer 必须自动推导：

```typescript
const item = await getItem(1)
```

结果类型：

```typescript
Item | null
```

## 10.2 回调类型

Main：

```typescript
export async function execute(
  callback: (
    value: number
  ) => Promise<string>
) {
  return callback(100)
}
```

Renderer 必须正确推导：

- callback 参数类型。
- callback 返回值类型。
- execute 返回值类型。

## 10.3 Class 类型

必须支持：

- Class 方法类型。
- Getter 类型。
- Setter 类型。
- 属性类型。
- 私有属性保护。
- 继承关系。
- 嵌套对象类型。
- 方法返回对象类型。
- 函数返回类型。

远程对象的属性访问和方法调用必须正确反映异步边界。

不能为了类型检查通过而将远程对象简单声明为 `any`。

## 10.4 事件类型

必须支持事件名称与参数之间的映射。

例如：

```typescript
interface AppEvents {
  'item:updated': {
    id: number
    name: string
  }
}
```

订阅：

```typescript
subscribe('item:updated', (data) => {
  data.id
  data.name
})
```

必须自动推导参数类型。

## 10.5 类型生成

建议采用 TypeScript Compiler API 分析服务模块 AST。

必须正确处理：

- Interface。
- Type Alias。
- Generic。
- Union。
- Intersection。
- Optional Parameters。
- Overload。
- Relative Imports。
- Nested Types。
- Class。
- Callback。
- Function Return。
- Event Map。

运行时代码与类型声明必须完全隔离。

不能简单地将 Main 原始模块导入 Renderer。

### 10.5.1 类型产物透明性与源码导航

透明性不仅指调用语法，也包括项目目录和编辑器导航。以下要求均为强制验收项：

1. **不得向业务源码目录添加任何生成文件或目录。** 不得在 `src/main`、`src/preload`、`src/renderer` 或其他业务 `src` 目录中写入 RPC 声明、映射、清单、缓存或辅助模块，也不得为了接入 RPC 修改业务文件。
2. 类型声明应生成到 `node_modules` 中与 `importPrefix` 对应的包式解析路径。TypeScript 必须能够自动解析，不得要求开发者额外修改 `tsconfig`、添加 `include`、`reference` 或手动导入声明。
3. 每个服务导出必须生成准确的声明源映射（`.d.ts.map`），映射目标是 Main 中真实导出符号的源码位置，而不只是文件级位置。
4. 在 Renderer 导入符号上执行 **Go to Implementations** 时，必须定位到真实 Main 函数、变量函数或 Class 声明。不得将生成的 `.d.ts` 作为最终导航结果。
5. 例如，对 `@main/services/task` 的 `createHandler` 执行 **Go to Implementations**，必须定位到 `src/main/services/task.ts` 内 `createHandler` 的函数声明及其函数体，而不是 `electron-main-rpc.d.ts`。
6. 用户不得被迫通过全文搜索、命名约定或阅读生成声明来寻找真实服务实现。生成文件只承担内部类型适配，不应成为用户理解业务代码的入口。
7. 服务新增、修改、删除和热更新时，声明与源映射必须同步更新；删除服务后不得残留失效映射。
8. 必须保留完整的远程类型转换能力，包括函数、回调、泛型、重载、Class、Getter/Setter、嵌套对象和对象控制方法。不得用 `any`、直接导出 Main 原始类型、关闭类型检查或删除既有类型功能规避导航问题。
9. 类型生成方案不得改变 Renderer 运行时的虚拟模块代理机制，也不得把 Main 实现打包进 Renderer。

启用类型生成时，`importPrefix` 必须是可被 TypeScript 按包路径解析的裸模块前缀，例如 `@main/services`。相对路径、`#` 内部导入或其他仅由构建工具识别的别名不能用于自动类型生成；仅需运行时代理时可设置 `types: false`，不得悄悄向业务 `src` 回退写文件。

---

# 11. 安全要求

安全性是强制要求。

## 11.1 Electron 安全配置

不得要求用户关闭：

```typescript
contextIsolation: true
```

不得要求用户开启：

```typescript
nodeIntegration: true
```

必须兼容 Electron 默认的安全隔离模式。

## 11.2 最小化 Bridge

Preload 只暴露内部 RPC 必须的最小接口。

不能暴露：

- 完整 ipcRenderer。
- ipcMain。
- process。
- require。
- 任意 Node.js 模块。
- 任意 Main 模块动态加载能力。

## 11.3 来源校验

Main 必须验证：

- sender 是否来自合法 BrowserWindow。
- frame 是否属于允许的主 frame。
- URL / origin 是否属于当前应用可信范围。
- 是否允许 iframe 发起调用。
- 对象引用是否属于当前调用窗口。
- 回调引用是否属于当前调用窗口。
- 远程对象是否具有访问权限。

默认只允许应用自身可信 Renderer 调用。

## 11.4 对象代理安全

对象代理不能成为绕过服务白名单的通道。

必须限制：

- `constructor`。
- `prototype`。
- `__proto__`。
- 危险属性。
- 未授权属性。
- 不允许访问的内部对象。
- 不允许调用的方法。

不能仅依靠 Renderer Proxy 实现安全控制。

所有权限检查必须在 Main 执行。

---

# 12. 开发模式和生产构建

## 12.1 开发模式

必须支持 electron-vite 开发模式。

要求：

- Main、Preload、Renderer 正常构建。
- 自动生成 RPC 代码。
- Renderer import 自动转换。
- 函数代理正常工作。
- 回调双向调用正常工作。
- Class 实例代理正常工作。
- 远程对象属性操作正常工作。
- 发布订阅正常工作。
- 服务修改后自动更新。
- 服务新增后重新扫描。
- 服务删除后清除旧映射。
- 类型声明及源码导航映射同步更新。
- 服务删除后同步清理对应的声明与映射。
- 整个开发过程中不向业务 `src` 写入任何生成产物。

如果 Main 服务变更需要 Electron 正常重启，应采用 electron-vite 原有的重启机制。

不能要求开发者手动重新注册 RPC。

## 12.2 生产构建

必须支持：

```bash
npm run build
```

生产环境必须：

- 不依赖开发服务器。
- 不依赖开发环境绝对路径。
- 不依赖运行时源代码扫描。
- 不依赖外部 RPC 服务。
- 不依赖开发环境临时文件。
- 正确处理 Main 和 Preload 产物。
- 正确处理远程引用。
- 正确处理服务映射。
- 正确处理事件发布订阅。

## 12.3 多构建目标

必须研究 electron-vite 的真实构建流程。

不能假设根级 Vite 插件只执行一次。

不能假设 Main、Preload、Renderer 一定共享同一个插件实例。

必须保证不同构建目标能够使用一致的服务元数据。

优先采用：

- 稳定的虚拟模块。
- 构建期生成文件。
- 明确的构建目标识别。
- 统一的元数据生成机制。
- 确定性的服务映射。

---

# 13. 多窗口与生命周期

必须支持多个 BrowserWindow。

要求：

- 多窗口能够同时调用 Main 服务。
- 多窗口能够同时订阅事件。
- 事件可以全局广播或定向发送。
- 不同窗口的回调引用相互隔离。
- 不同窗口的远程对象引用相互隔离。
- 一个窗口关闭不影响其他窗口。
- 窗口关闭时自动清理对应对象引用。
- 窗口关闭时自动清理回调。
- 窗口关闭时自动清理事件订阅。
- 不产生持续的无效 IPC 资源。

必须考虑 Renderer 崩溃、页面刷新和 WebContents 销毁等情况。

远程对象的生命周期管理不能仅依赖 Renderer 正常调用释放接口。

应结合窗口销毁清理及 FinalizationRegistry 等机制进行资源回收，并提供必要的显式释放能力。

---

# 14. 性能要求

- 优先使用 Electron 原生 IPC。
- 不启动额外 HTTP 服务。
- 不使用 WebSocket。
- 不使用轮询。
- 不启动额外后台进程。
- 不为每个函数动态创建 IPC Handler。
- 优先采用固定 IPC Channel。
- 使用 Main Dispatcher 分发请求。
- 不在 Renderer 启动时加载全部 Main 服务。
- 不将 Main 服务代码打包进 Renderer。
- 减少不必要的数据复制。
- 合理复用远程对象引用。
- 避免重复创建回调代理。
- 对对象引用及回调进行及时清理。
- 事件发布采用高效的订阅者分发机制。

需要针对以下场景进行性能测试：

1. 高频普通函数调用。
2. 大量回调函数。
3. 多层回调。
4. Class 实例频繁方法调用。
5. 高频远程属性读取。
6. 多窗口同时调用。
7. 大量事件订阅者。
8. 高频事件广播。
9. 大量远程对象创建与释放。

需要记录 RPC 本身的额外延迟和内存开销。

---

# 15. 异常与边界情况

必须覆盖：

1. 调用不存在的服务。
2. 调用不存在的方法。
3. 不存在的对象引用。
4. 无效函数引用。
5. 无效回调引用。
6. 回调执行异常。
7. 回调超时。
8. 回调返回无法传输的数据。
9. Main 服务执行异常。
10. 远程对象属性不存在。
11. Getter 执行异常。
12. Setter 执行异常。
13. 远程对象被释放。
14. Renderer 窗口关闭。
15. Renderer 页面刷新。
16. Preload Bridge 未初始化。
17. 服务文件不存在。
18. 服务目录为空。
19. 服务文件语法错误。
20. 重复服务名称。
21. 重复方法名称。
22. 不可信来源调用。
23. 对象引用跨窗口访问。
24. 多窗口同时调用。
25. 多窗口事件订阅。
26. 事件取消订阅。
27. 服务文件热更新。
28. 生产环境路径映射错误。
29. 远程对象循环引用。
30. 不支持的数据类型。
31. RPC 请求超时。
32. Renderer 崩溃。
33. Main 服务执行期间窗口被关闭。

所有错误必须有明确提示。

不能因为单个请求异常导致整个 RPC 系统失效。

---

# 16. 推荐项目目录

```text
electron-main-rpc/
│
├── src/
│   ├── index.ts
│   ├── events.ts
│   │
│   ├── plugin/
│   │   ├── index.ts
│   │   ├── config.ts
│   │   ├── detect-target.ts
│   │   ├── scanner.ts
│   │   ├── resolver.ts
│   │   ├── generator.ts
│   │   ├── type-generator.ts
│   │   ├── virtual-modules.ts
│   │   └── watcher.ts
│   │
│   ├── runtime/
│   │   ├── protocol.ts
│   │   ├── errors.ts
│   │   ├── main-dispatcher.ts
│   │   ├── preload-bridge.ts
│   │   ├── renderer-client.ts
│   │   │
│   │   ├── callbacks/
│   │   │   ├── callback-registry.ts
│   │   │   └── callback-proxy.ts
│   │   │
│   │   ├── objects/
│   │   │   ├── object-registry.ts
│   │   │   ├── object-proxy.ts
│   │   │   ├── object-reference.ts
│   │   │   └── lifecycle.ts
│   │   │
│   │   ├── events/
│   │   │   ├── event-publisher.ts
│   │   │   ├── event-subscriber.ts
│   │   │   └── event-registry.ts
│   │   │
│   │   └── serialization/
│   │       ├── encode.ts
│   │       └── decode.ts
│   │
│   └── types/
│       ├── options.ts
│       ├── rpc.ts
│       ├── objects.ts
│       ├── callbacks.ts
│       └── events.ts
│
├── tests/
│   ├── scanner.test.ts
│   ├── resolver.test.ts
│   ├── generator.test.ts
│   ├── callbacks.test.ts
│   ├── objects.test.ts
│   ├── events.test.ts
│   ├── lifecycle.test.ts
│   ├── serialization.test.ts
│   ├── types.test.ts
│   └── integration/
│       ├── basic-rpc/
│       ├── callbacks/
│       ├── remote-objects/
│       ├── events/
│       ├── multi-window/
│       └── security/
│
├── examples/
│   └── electron-vite/
│
├── package.json
├── tsconfig.json
├── tsup.config.ts
├── README.md
├── LICENSE
└── CHANGELOG.md
```

允许根据实际实现调整目录，但必须保持插件、运行时、对象代理、回调管理、事件管理和类型生成逻辑分离。

---

# 17. npm 包发布要求

项目必须是独立 npm 包。

安装方式：

```bash
npm install electron-main-rpc
```

`package.json` 必须正确设置：

- name。
- version。
- description。
- type。
- main。
- module。
- types。
- exports。
- files。
- peerDependencies。
- engines。

要求提供：

- ESM 构建。
- 必要时提供 CommonJS 构建。
- TypeScript 声明。
- 插件入口。
- 事件 API 入口。
- 运行时必要模块。

Electron 应作为 peerDependency，避免引入重复 Electron 运行时。

尽量减少第三方运行时依赖。

---

# 18. 自动化测试与验收

不能仅通过模拟 Vite 插件调用来判断项目完成。

必须创建真实 Electron + electron-vite 集成测试项目。

## 18.1 基础 RPC 测试

Main：

```typescript
export function add(a: number, b: number) {
  return a + b
}

export async function getData(id: number) {
  return {
    id,
    name: 'Test'
  }
}

export function throwError() {
  throw new Error('Test error')
}
```

Renderer：

```typescript
import {
  add,
  getData,
  throwError
} from '@main/services/test'

const sum = await add(1, 2)

console.log(sum)

const data = await getData(1)

try {
  await throwError()
} catch (error) {
  console.error(error)
}
```

## 18.2 回调测试

必须测试：

- Renderer 函数传递给 Main。
- Main 调用 Renderer 回调。
- Renderer 异步回调。
- 回调返回值。
- Main 等待回调结果。
- 多层回调。
- 回调异常。
- 回调释放。

## 18.3 Class 和对象代理测试

必须测试：

- Class 实例返回。
- 远程方法调用。
- this 正确绑定。
- 属性读取。
- 属性修改。
- Getter。
- Setter。
- 嵌套对象。
- 方法返回对象。
- 函数返回对象。
- 同一对象重复引用。
- 对象释放。
- 窗口关闭后的资源清理。

## 18.4 发布订阅测试

必须测试：

- Main 发布事件。
- Renderer 订阅事件。
- 多个订阅者。
- 多窗口订阅。
- 全局广播。
- 定向发送。
- 取消订阅。
- 窗口关闭清理。
- 事件参数类型推导。
- 事件监听器异常隔离。

## 18.5 类型测试

必须使用：

```bash
tsc --noEmit
```

验证：

- 普通函数参数。
- 函数返回值。
- 可选参数。
- 联合类型。
- 自定义接口。
- 嵌套类型。
- 泛型。
- 回调参数。
- 回调返回值。
- Class 方法。
- Getter / Setter。
- 远程对象属性。
- 事件名称。
- 事件参数。
- 多服务类型隔离。
- 类型生成前后业务 `src` 中不存在任何 RPC 生成文件或目录。
- `createHandler` 的 Go to Implementations 结果映射到 `src/main/services/task.ts` 的真实函数名和函数体位置。
- 服务新增、修改、删除后声明及映射同步更新，无失效残留。
- 普通函数、回调、Class、对象和事件的原有类型推导不得因源码导航支持而退化为 `any`。

## 18.6 安全测试

必须验证：

- Renderer 无法访问 ipcRenderer。
- Renderer 无法访问 Node.js API。
- 非白名单服务不能调用。
- 非白名单方法不能调用。
- 非可信来源不能调用。
- 不能访问危险属性。
- 不能跨窗口访问未授权对象。
- Main 服务代码不会进入 Renderer Bundle。
- 回调引用不能跨窗口伪造访问。

## 18.7 构建测试

必须真实运行：

```bash
npm run dev
```

```bash
npm run build
```

验证开发和生产模式。

必须验证多窗口、服务新增、服务删除、服务修改以及路径映射。

---

# 19. 明确禁止的实现方案

以下方案不符合项目需求：

### 19.1 手动注册服务

```typescript
registerMainRpc({
  database,
  item
})
```

### 19.2 手动初始化 Preload

```typescript
exposePreloadRpc()
```

### 19.3 window 全局对象调用

```typescript
window.services.database.getItem(1)
```

### 19.4 手动 IPC Handler

```typescript
ipcMain.handle('get-item', ...)
```

### 19.5 手动 RPC Client

```typescript
const rpc = createRPCClient()

rpc.call('database.getItem', 1)
```

### 19.6 将 Main 原始模块导入 Renderer

```typescript
import {
  getItem
} from '../../main/services/item'
```

如果导致 Main 服务实现进入 Renderer Bundle，属于严重错误。

### 19.7 只支持普通函数

不能将项目限制为简单的：

```typescript
function remoteCall() {
  return ipcRenderer.invoke(...)
}
```

必须实现完整的回调、对象代理及事件发布订阅。

### 19.8 通过 JSON 序列化模拟对象代理

不能将 Class 实例简单转换为 JSON 对象。

不能丢失 Main 对象的内部状态和方法执行环境。

### 19.9 通过关闭 Electron 安全配置实现透明调用

禁止关闭 contextIsolation 或开启 nodeIntegration。

### 19.10 仅提供 Demo

最终交付必须是可以独立安装的 npm 包。

Examples 仅用于集成验证。

### 19.11 在业务目录写入生成产物

禁止在业务 `src` 中生成 `electron-main-rpc.d.ts`、声明映射、缓存、清单或辅助目录。禁止要求用户把这些产物纳入自己的业务代码管理。

### 19.12 将实现导航停留在生成声明

生成声明不能成为 Go to Implementations 的最终目标。必须提供准确声明映射，让用户直接到达 Main 中的真实函数、变量函数或 Class 实现。不得要求用户再根据名称搜索服务源码。

### 19.13 通过删除功能规避透明性问题

不得为了移动声明或修复导航而删除类型生成、远程类型转换、回调、对象代理、Class、事件、热更新或其他既有能力。也不得以 `any`、跳过类型检查或让 Renderer 直接导入 Main 实现作为替代。

---

# 20. 开发实施阶段

必须分阶段实施，每个阶段完成后运行测试。

## 阶段一：插件基础

- npm 包结构。
- electron-vite 插件入口。
- 构建目标识别。
- 配置解析。
- 服务目录扫描。
- 稳定服务路径映射。
- 虚拟模块基础。

验收：能够扫描服务并生成准确的服务元数据。

## 阶段二：基础 RPC

- Main Dispatcher。
- 自动 IPC Handler 注册。
- Preload Bridge 自动生成。
- Renderer import 转换。
- 普通函数调用。
- Promise 统一返回。
- 错误传播。

验收：Renderer 可以直接调用 Main 导出函数。

## 阶段三：双向函数代理

- 函数引用注册。
- 函数作为参数传递。
- 函数作为返回值。
- Main 调用 Renderer 回调。
- Renderer 调用 Main 回调。
- 异步回调。
- 回调返回值。
- 回调异常。
- 引用生命周期。

验收：能够进行完整的双向嵌套函数调用。

## 阶段四：远程对象与 Class 代理

- 远程对象注册表。
- 对象引用 ID。
- Class 实例代理。
- 方法调用。
- this 绑定。
- 属性读取。
- 属性修改。
- Getter / Setter。
- 嵌套对象代理。
- 对象引用身份管理。
- 对象生命周期。

验收：Renderer 能够操作 Main 中的真实对象实例，而不是对象副本。

## 阶段五：发布订阅

- Main 事件发布器。
- Renderer 事件订阅器。
- 事件分发。
- 多订阅者。
- 多窗口广播。
- 定向发送。
- 取消订阅。
- 自动资源清理。
- 事件类型生成。

验收：Renderer 能够直接订阅 Main 发布的事件。

## 阶段六：TypeScript 类型系统

- 服务函数类型生成。
- 回调函数类型生成。
- Class 类型处理。
- 远程对象类型。
- Getter / Setter 类型。
- 事件类型。
- 自定义类型依赖。
- 类型检查。

验收：运行时能力与 TypeScript 类型定义保持一致。

## 阶段七：安全、性能与生产构建

- 来源校验。
- 服务白名单。
- 对象引用权限。
- 回调权限。
- 多窗口隔离。
- 资源清理。
- 性能测试。
- 生产构建。
- Windows、macOS、Linux 路径兼容。

验收：生产环境能够正常运行，且不破坏 Electron 安全隔离。

## 阶段八：发布

- README。
- 完整 API 文档。
- Examples。
- 单元测试。
- Electron 集成测试。
- npm package 构建。
- npm pack 验证。
- 发布配置。

验收：能够通过 npm 独立安装并集成到真实 Electron + electron-vite 项目。

---

# 21. 最终验收标准

| 验收项目 | 要求 |
|---|---|
| 独立 npm 包 | 必须 |
| 一次插件配置 | 必须 |
| Main 自动 Dispatcher | 必须 |
| Preload 自动 Bridge | 必须 |
| Renderer 自动 import 转换 | 必须 |
| 普通函数调用 | 必须 |
| 函数作为参数 | 必须 |
| 函数作为返回值 | 必须 |
| 双向回调 | 必须 |
| 异步回调 | 必须 |
| Class 实例代理 | 必须 |
| 远程对象属性操作 | 必须 |
| 嵌套对象代理 | 必须 |
| 对象引用管理 | 必须 |
| Main 事件发布 | 必须 |
| Renderer 事件订阅 | 必须 |
| 多窗口事件分发 | 必须 |
| TypeScript 类型推导 | 必须 |
| 业务 `src` 零生成文件及目录 | 必须 |
| Go to Implementations 直达 Main 真实实现 | 必须 |
| 声明与映射随服务热更新 | 必须 |
| 开发模式 | 必须 |
| 生产构建 | 必须 |
| 多窗口支持 | 必须 |
| 安全校验 | 必须 |
| 生命周期管理 | 必须 |
| Electron 集成测试 | 必须 |

---

# 22. Agent 执行要求

1. 不要只输出设计方案，必须真正创建完整项目源码。
2. 最终交付必须是独立 npm 包。
3. 不要将项目限制为 Main、Preload、Renderer 三个示例文件。
4. 必须研究当前 electron-vite 的实际构建流程。
5. 必须通过真实 Electron 集成测试验证。
6. 不允许要求用户手动注册 RPC 服务。
7. 不允许要求用户手动初始化 Preload。
8. 不允许要求用户通过 window 全局对象调用 RPC。
9. 不允许将 Main 服务实现打包进 Renderer。
10. 不允许通过关闭 Electron 安全配置实现透明调用。
11. 不允许将回调函数、Class 实例和对象代理排除在第一阶段之外。
12. 必须实现双向函数代理和异步回调。
13. 必须实现远程对象引用和生命周期管理。
14. 必须实现 Main 发布订阅系统。
15. 必须保证 TypeScript 类型与运行时行为一致。
16. 不得将无法可靠实现的 JavaScript 或 Electron 原生对象行为伪装成完整透明支持。
17. 对存在技术边界的能力，必须明确实现边界，不能静默降级。
18. 每个实施阶段都必须运行测试。
19. 不得将未经验证的功能描述为已经实现。
20. 最终提供完整源代码、README、示例工程和测试代码。
21. 不得在业务 `src` 中添加任何生成文件或目录，也不得要求用户手动维护生成声明。
22. 必须为生成声明提供精确到真实导出符号的源码映射，并自动验证 Go to Implementations 直达 Main 实现。
23. 不得通过删除或弱化既有功能、使用 `any`、跳过类型检查来实现上述透明性。
24. 服务新增、修改和删除时，声明、源码映射及缓存清理必须与运行时映射保持一致。

---

# 23. 最终使用体验

开发者只需要安装：

```bash
npm install electron-main-rpc
```

配置一次：

```typescript
import { defineConfig } from 'electron-vite'
import { electronRPC } from 'electron-main-rpc'

export default defineConfig({
  plugins: [
    electronRPC({
      services: 'src/main/services',
      importPrefix: '@main/services'
    })
  ]
})
```

Main 定义普通函数：

```typescript
export async function getItem(id: number) {
  return {
    id,
    name: 'Item A'
  }
}
```

Main 定义 Class：

```typescript
export class ItemManager {
  private items = new Map()

  add(id: number, name: string) {
    this.items.set(id, name)
  }
}
```

Renderer 直接导入：

```typescript
import {
  getItem,
  ItemManager
} from '@main/services/item'
```

直接调用：

```typescript
const item = await getItem(1)

const manager = new ItemManager()

await manager.add(1, 'Item A')
```

传递回调：

```typescript
await execute(async (value) => {
  return value * 2
})
```

订阅 Main 事件：

```typescript
import {
  subscribe
} from 'electron-main-rpc/events'

const unsubscribe = subscribe(
  'item:updated',
  (item) => {
    console.log(item)
  }
)
```

以上操作不需要开发者编写任何 RPC 注册、初始化、IPC Handler 或 Preload Bridge 代码。

**最终目标不是让 Renderer 学会如何调用 Main，而是让 Main 中的函数和对象能够以尽可能自然的 JavaScript 调用方式出现在 Renderer 的模块系统中。**

RPC 是底层实现机制，不应该成为业务开发者需要感知的编程模型。

这就是 `electron-main-rpc` 第一阶段必须实现的完整核心能力。