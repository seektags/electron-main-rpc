# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 格式，并使用语义化版本。

## [0.1.0] - 2026-12-29

### Added

- electron-vite Main、Preload、Renderer 构建期自动注入与虚拟服务模块。
- 服务目录递归扫描、固定 IPC Dispatcher、服务白名单和严格错误传播。
- 双向函数代理，支持异步回调、嵌套 RPC、回调返回值、函数返回值及超时。
- Class 和含方法对象的远程代理，支持构造、方法、Getter/Setter、嵌套属性、引用复用及释放。
- Main 事件广播、定向/排除发送、Renderer 多订阅者和多窗口生命周期管理。
- 基于 TypeScript Compiler API 的服务声明生成，以及全局 `ElectronRPCEvents` 事件类型映射。
- 结构化克隆数据处理、特殊类型显式错误、窗口级访问控制和自动资源清理。
- 单元测试、类型测试和真实 Electron 生产/开发集成测试；开发验收覆盖服务修改、新增与删除。
- 最小 electron-vite 示例、使用文档和 MIT 许可证。

### Compatibility

- electron-vite 5 不执行根级 `plugins`，因此需在 `main`、`preload`、`renderer` 三段中分别调用 `electronRPC(options)`；无需额外 Main/Preload 初始化。
