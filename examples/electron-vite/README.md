# electron-vite 示例

从仓库根目录构建库后，在本目录安装并运行：

```bash
npm install --install-links
npm run dev
```

生产构建与类型检查：

```bash
npm run build
npm run typecheck
```

示例只配置 `electron.vite.config.ts`，Main 和 Preload 中没有 RPC 注册或初始化代码。服务声明与声明映射会在首次开发或生产构建时生成到 `node_modules/@main/services/`，不会向业务 `src` 添加文件。TypeScript 会自动解析这些声明；执行 **Go to Implementations** 会通过声明映射定位到 Main 中的真实服务函数。

这里的依赖通过 `file:../..` 指向仓库源码；`--install-links` 让 npm 按实体包安装它，避免本地软链接把 Vite 类型解析成两份。发布后的普通 npm 安装不需要这个参数。
