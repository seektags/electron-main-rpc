# electron-main-rpc
[English](README.md) | 简体中文  

面向 Electron + electron-vite 的 TypeScript 透明 RPC 库。Renderer 直接导入 Main 服务模块的具名导出，构建插件自动生成 Dispatcher、Preload Bridge、远程代理和类型声明；业务代码不需要手动注册 IPC、初始化 Main/Preload，也不需要通过 `window.services` 调用。

## 功能

- 普通及异步函数远程调用，统一返回 Promise。
- Renderer 回调传给 Main，支持异步回调、嵌套 RPC、返回值和异常传播。
- Main 返回函数、含方法对象和 Class 实例，实际执行仍留在 Main。
- 远程方法、Getter/Setter、嵌套属性、`this` 绑定、稳定引用和显式释放。
- 多窗口事件广播、定向发送、排除发送和取消订阅。
- 服务目录递归扫描、虚拟模块、Main/Preload 入口自动注入和声明生成。
- 开发模式服务修改、新增、删除后的重新扫描及 electron-vite 重启。
- 固定 IPC Channel、服务白名单、窗口级引用隔离和最小化 Preload Bridge。

## 环境与安装

要求 Node.js `>=20.19`、Electron `>=28`。支持 electron-vite `>=2`，当前真实集成测试使用 electron-vite 5、Vite 7 和 Electron 39。

```bash
npm install electron-main-rpc
npm install --save-dev electron electron-vite vite
```

## 快速开始

### 1. 配置 electron-vite

```ts
// electron.vite.config.ts
import { defineConfig } from 'electron-vite'
import { electronRPC } from 'electron-main-rpc'

const options = {
  services: 'src/main/services',
  importPrefix: '@main/services'
}

export default defineConfig({
  main: { plugins: [electronRPC(options)] },
  preload: { plugins: [electronRPC(options)] },
  renderer: { plugins: [electronRPC(options)] }
})
```

> **electron-vite 5 兼容性说明：**其 `resolveConfig` 只读取 `main`、`preload`、`renderer` 三段配置，根级 `plugins` 不会执行。因此必须把同一份选项分别传给三端。三次 `electronRPC(options)` 会创建独立插件实例，不需要、也不应复用同一个实例。这是当前上游加载方式决定的配置差异；除此之外不需要任何 RPC 初始化代码。

Main 和 Preload 入口由插件自动注入。Preload 文件可以为空模块：

```ts
// src/preload/index.ts
export {}
```

如果没有可识别的 Main 或 Preload 入口，插件会明确报错，不会降级为 Renderer 直接访问 IPC。

### 2. 编写 Main 服务

```ts
// src/main/services/item.ts
export interface Item {
  id: number
  name: string
}

export async function getItem(id: number): Promise<Item> {
  return { id, name: 'Item A' }
}

export function getVersion() {
  return '1.0.0'
}
```

### 3. 在 Renderer 中直接导入

```ts
import { getItem, getVersion } from '@main/services/item'

const item = await getItem(1) // Item
const version = await getVersion() // string；同步 Main 函数也返回 Promise
```

`@main/services/item` 是构建期虚拟模块，不会把 Main 实现加载或打包进 Renderer。类型声明及声明映射默认生成到 `node_modules/@main/services/`，由 TypeScript 按包路径自动解析，不需要修改 `tsconfig`、手动 `include` 或引用声明文件。业务 `src` 目录不会被添加任何 RPC 生成文件或目录。修改、新增或删除服务后，声明及映射会同步更新。

声明映射指向 Main 服务源码。对 `createHandler` 等导入符号执行 **Go to Implementations** 时，编辑器会定位到 `src/main/services/task.ts` 中真正的导出函数，而不是生成的 `.d.ts`。生成声明仅承担远程类型适配，不是用户需要阅读或搜索的服务索引。

## 函数与回调

```ts
// Main: src/main/services/task.ts
export async function execute(callback: (value: number) => Promise<number> | number) {
  const result = await callback(100)
  return result * 2
}

export function createHandler() {
  return (value: number) => value * 2
}
```

```ts
// Renderer
import { createHandler, execute } from '@main/services/task'

const result = await execute(async value => value + 50) // 300
const handler = await createHandler()
console.log(await handler(10)) // 20
```

回调是真正可等待的双向函数代理，不使用字符串序列化。回调中再次调用 Main 服务、多个回调、回调异常传播均受支持。请求和回调默认超时为 30 秒，可通过 `timeout` 调整。

## Class、对象与属性

```ts
// Main: src/main/services/counter.ts
export class Counter {
  private internal: number

  constructor(initial = 0) {
    this.internal = initial
  }

  get value() {
    return this.internal
  }

  increment() {
    return ++this.internal
  }
}

export function createUser() {
  return {
    name: 'Tom',
    address: { city: 'Singapore' },
    rename(name: string) {
      this.name = name
    }
  }
}
```

```ts
// Renderer
import { Counter, createUser } from '@main/services/counter'

const counter = new Counter(10) // 立即得到代理，构造与后续操作自动排队
await counter.increment()
console.log(await counter.value) // 11

const user = await createUser()
console.log(await user.name)
await user.rename('Jack')
await user.$set('name', 'Tom')
console.log(await user.address.city)
await user.address.$set('city', 'Tokyo')
console.log(await user.$has('address'))
console.log(await user.$keys())
await user.$release()
```

远程对象提供：

- `await object.property`：读取属性或 Getter。
- `await object.method(...args)`：在原对象上执行方法，保留 `this`。
- `await object.$set(key, value)`：确认属性或 Setter 已完成修改。
- `await object.$has(key)` / `await object.$keys()`：查询属性。
- `object.$ref`：只读引用描述符。
- `await object.$release()`：显式释放，重复释放本地代理是安全的。

所有跨进程属性和方法操作都是异步的。不要使用 `object.property = value`，远程 Proxy 会要求改用可等待的 `$set`。同一窗口内重复传递同一实例会复用引用；不同窗口不能互相使用对象或回调 ID。窗口销毁、Renderer 崩溃和主 frame 导航会触发清理，代理垃圾回收还会通过 `FinalizationRegistry` 辅助释放；关键资源仍建议显式 `$release()`。

## Main 事件发布订阅

使用全局接口声明合并定义事件映射。未声明事件名称时接口为空，事件名暂时接受字符串；一旦应用声明了 `ElectronRPCEvents`，事件名和载荷就会严格检查。

```ts
// src/renderer/src/events.d.ts（也可放在其他被 tsconfig 包含的声明文件）
declare global {
  interface ElectronRPCEvents {
    'item:updated': { id: number; name: string }
    'task:progress': { taskId: string; progress: number }
  }
}

export {}
```

```ts
// Main 服务
import { publish, publishExcept, publishTo } from 'electron-main-rpc'

export function updateItem(id: number, name: string) {
  const item = { id, name }
  publish('item:updated', item) // 所有已订阅窗口
  // publishTo(webContentsId, 'item:updated', item) // 指定窗口
  // publishExcept(webContentsId, 'item:updated', item) // 排除指定窗口
  return item
}
```

```ts
// Renderer
import { subscribe } from 'electron-main-rpc/events'

const unsubscribe = subscribe('item:updated', item => {
  console.log(item.id, item.name)
})

await unsubscribe.ready // 需要确认订阅已生效时等待
await unsubscribe() // 组件卸载时取消
```

`publish*` 返回 `{ sent, failed }`。同一 Renderer 的多个监听器共享一次 Main 订阅，并由 Renderer 本地分发。单个监听器异常会隔离记录，不影响其他监听器。事件是实时通知，不做离线持久化；订阅前发布的历史事件不会补发。页面或窗口关闭后订阅自动清理。

## 配置项

```ts
export interface ElectronRPCOptions {
  services: string
  importPrefix?: string    // 默认 '@main/services'
  channelPrefix?: string   // 默认 'electron-main-rpc'
  types?: boolean          // 默认 true
  include?: string[]       // 默认 ['**/*.{ts,js,mts,mjs}']
  exclude?: string[]       // 默认 ['**/*.test.*', '**/*.spec.*']
  debug?: boolean          // 默认 false
  timeout?: number         // 默认 30000 ms
}
```

服务目录相对应用根目录解析，递归扫描。服务模块支持具名函数声明、函数表达式/箭头函数变量和可构造 Class；不支持默认导出、抽象 Class 远程构造或任意模块动态加载。未导出的内部函数不会进入白名单。

启用自动类型生成时，`importPrefix` 必须是 `@main/services` 这类可由 TypeScript 按包路径解析的裸模块前缀。相对路径、`#` 内部导入或仅由构建工具识别的别名可在 `types: false` 下继续使用运行时代理，但插件不会为了兼容这些别名而向业务 `src` 写入声明。

## 开发、构建与示例

```bash
npm run dev       # electron-vite 开发模式，沿用其 Main 重启和 Renderer 刷新机制
npm run build     # 生产构建
npm run typecheck # 在初次 dev/build 生成透明声明后执行
```

完整最小工程见 `examples/electron-vite`。生产构建在构建期固化服务映射，不需要开发服务器、运行时源码扫描、额外 HTTP/WebSocket 服务或后台 RPC 进程。

## 安全模型

- 保持 `contextIsolation: true`、`nodeIntegration: false`，兼容 sandboxed Preload。
- Preload 只暴露内部 `__electronMainRPC__` 的 `invoke`、`respond`、`on`，不暴露完整 `ipcRenderer`、`process`、`require` 或 Node 模块。
- Main 只接受 BrowserWindow 主 frame 的可信来源：生产 `file:` 页面；未打包开发环境的 localhost/loopback HTTP(S)。iframe 和其他来源默认拒绝。
- 服务与导出采用构建期白名单；Main 端再次检查对象归属、危险属性及 TypeScript `private`/`protected` 成员。
- 类型修饰符是静态策略的一部分；不要把不可信输入或敏感对象随意作为 RPC 返回值。远端对象方法本身仍应执行业务授权。

## 数据与边界

普通数据优先使用 Electron 结构化克隆，支持字符串、数值、布尔值、`null`、`undefined`、数组、普通对象、`Date`、`Map`、`Set`、`ArrayBuffer`、TypedArray 和循环数据。函数及需要保留状态的对象转为远程引用，错误会带名称、消息、堆栈和 RPC 错误码传播。

`WeakMap`、`WeakSet`、Stream、Electron/Node 原生对象及依赖特殊内部槽的第三方对象不会被假装完整代理；不支持时会明确报错。此类能力需要专门适配器。第一阶段也不提供同步阻塞 RPC、DOM 跨进程代理、任意原生资源代理或跨进程共享 JavaScript 执行环境。

## 测试

```bash
npm run typecheck
npm test
npm run test:types
npm run test:integration       # 真实 Electron 生产构建、多窗口、安全与性能观测
npm run test:integration:dev   # 真实开发服务器及服务修改/新增/删除热更新
npm run pack:check
```

集成报告输出到 `tests/integration/results/`。RPC 延迟和内存数据仅是当前机器的单次观测，不是跨平台性能承诺。

## License

MIT
