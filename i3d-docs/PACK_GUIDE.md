# @imaping/cesium 打包与发布指南

本文档说明如何将本仓库（基于 CesiumJS 定制修改）打包为单包独立分发的 `@imaping/cesium`，整体结构对齐 `mars3d-cesium`：仅包含已构建的 `Build/Cesium/` 产物和类型声明，不携带源码与 `@cesium/*` 运行时依赖。

## 1. 背景与设计思路

本仓库根目录是一个 npm workspaces monorepo，如果直接在根目录执行 `npm pack`，会带来以下问题：

- 根目录 `package.json` 的 `dependencies` 声明了官方 `@cesium/core`、`@cesium/engine`、`@cesium/gltf`、`@cesium/widgets` 和 `protobufjs`，下游项目安装 `.tgz` 时会从 npm 拉取官方原版包。
- 根目录 `Source/Cesium.js` 直接通过 `export * from "@cesium/*"` 转发子包，下游通过 ESM 引入 `@imaping/cesium` 时实际加载到的是官方 `@cesium/engine` 等包，而不是本地修改后的代码。
- 根目录还包含工程配置文件，甚至可能误将已有的 `*.tgz` 再次打进新包。

因此，本仓库通过 `scripts/pack-imaping.js` 采用「独立发布目录组装 + 纯 `Build/Cesium` 产物 + 空 `dependencies`」方案：

- 保持根目录 `package.json`（`workspaces`、`dependencies`、`exports` 等）不变，不影响本地开发与后续同步上游 Cesium（上游同步流程参见 `FORK_GUIDE.md`）。
- 在被 `.gitignore` 忽略的 `Build/imaping-cesium/` 目录中组装干净的发布包内容与发布专用 `package.json`，再执行 `npm pack`。

## 2. 常用命令

在仓库根目录执行：

```powershell
# 已有最新 Build/Cesium 与 Source/Cesium.d.ts 产物时，直接打包
npm run pack-imaping

# 修改源码后，一键重新构建产物、生成类型声明并打包
npm run release-imaping
```

其中 `package.json` 中对应的脚本为：

```json
{
  "scripts": {
    "pack-imaping": "node scripts/pack-imaping.js",
    "release-imaping": "npm run build-release && npm run build-ts && npm run pack-imaping"
  }
}
```

打包完成后会生成以下内容（均已配置 `.gitignore` 忽略）：

- 压缩包：仓库根目录 `imaping-cesium-<version>.tgz`（由 `/imaping-cesium-*.tgz` 忽略）
- 独立发布目录：`Build/imaping-cesium/`（由 `/Build` 忽略）

## 3. 脚本参数与发布到 npm

`scripts/pack-imaping.js` 支持以下命令行参数：

| 参数 | 说明 | 默认值 |
| --- | --- | --- |
| `--name <name>` | 指定发布包名 | `@imaping/cesium` |
| `--version <version>` | 指定发布版本号 | 根 `package.json` 的 `version` |
| `--out-dir <dir>` | 指定 `.tgz` 输出目录 | 仓库根目录 |
| `--no-pack` | 仅组装 `Build/imaping-cesium/`，不执行 `npm pack` | 关闭（默认打包） |
| `--help`, `-h` | 打印帮助信息 | - |

常见用法示例：

```powershell
# 自定义输出目录或版本号
node scripts/pack-imaping.js --version 1.148.1-custom --out-dir dist

# 仅组装发布目录，随后直接发布到 npm
node scripts/pack-imaping.js --no-pack
cd Build/imaping-cesium
npm publish
```

生成的发布专用 `package.json` 已内置 `"publishConfig": { "access": "public" }`，如需发布到私有源可按需在 `npm publish` 时指定 `--registry` 或调整该配置。

## 4. 产物结构与导出规范

`Build/imaping-cesium/` 目录结构如下：

```text
Build/imaping-cesium/
├── package.json
├── LICENSE.md          # 根仓库存在时复制
├── README.md           # 根仓库存在时复制
└── Build/
    └── Cesium/
        ├── Cesium.js
        ├── index.js
        ├── index.cjs
        ├── Cesium.d.ts # 从 Source/Cesium.d.ts 复制
        ├── Assets/
        ├── ThirdParty/
        ├── Widgets/
        └── Workers/
```

说明：

- 脚本仅复制 `Build/Cesium/` 下的 3 个入口文件（`index.js`、`index.cjs`、`Cesium.js`）和 4 个资源目录（`Assets`、`ThirdParty`、`Widgets`、`Workers`），跳过无文件的空目录（如 `Core`、`DataSources`、`Renderer`、`Scene`、`Shaders`、`Widget`）。
- 每次执行前会清空并重建 `Build/imaping-cesium/`，打包前会删除目标输出目录中已有的同名 `.tgz`，避免旧包被重复打入。

生成的发布专用 `package.json` 关键字段如下：

```json
{
  "name": "@imaping/cesium",
  "version": "1.148.1",
  "type": "module",
  "main": "./Build/Cesium/index.cjs",
  "module": "./Build/Cesium/index.js",
  "types": "./Build/Cesium/Cesium.d.ts",
  "exports": {
    ".": {
      "types": "./Build/Cesium/Cesium.d.ts",
      "import": "./Build/Cesium/index.js",
      "require": "./Build/Cesium/index.cjs"
    },
    "./Build/*": "./Build/*",
    "./package.json": "./package.json"
  },
  "files": [
    "Build/Cesium/**",
    "LICENSE.md",
    "README.md"
  ],
  "sideEffects": [
    "./Build/Cesium/ThirdParty/**/*",
    "./Build/Cesium/Widgets/**/*.css",
    "./Build/Cesium/Workers/*"
  ],
  "dependencies": {},
  "devDependencies": {},
  "publishConfig": {
    "access": "public"
  }
}
```

## 5. 下游项目安装与使用（以 `@imaping/i3d` 为例）

在下游项目中安装本地打包生成的 `.tgz`：

```powershell
pnpm add ..\i3d-cesium\imaping-cesium-1.148.1.tgz
```

由于 `dependencies` 为空，安装时不会再下载官方 `@cesium/engine` 等子包。

代码与静态资源引用方式：

```js
import * as Cesium from "@imaping/cesium";
import "@imaping/cesium/Build/Cesium/Widgets/widgets.css";
```

静态资源（`Assets`、`ThirdParty`、`Widgets`、`Workers`）均位于 `@imaping/cesium/Build/Cesium/` 下。

注意事项：

- 单包独立分发仅暴露 `.`、`./Build/*` 和 `./package.json`，不支持再从 `@imaping/cesium/Source/...` 导入单个未打包源码文件。
- 如果下游项目之前安装过 `@imaping/cesium-core`、`@imaping/cesium-engine`、`@imaping/cesium-gltf`、`@imaping/cesium-widgets`，在不再直接引用这些子包后可一并移除，只保留 `@imaping/cesium`。

## 6. 常见问题

### 6.1 报错 `Missing required build artifacts`

说明 `Build/Cesium/` 下的入口文件、资源目录或 `Source/Cesium.d.ts` 缺失。请先运行构建与类型生成命令，或直接运行一键命令：

```powershell
npm run build-release && npm run build-ts
# 或
npm run release-imaping
```

### 6.2 `git commit` 报错 `invoked package manager npx does not match required npm in package.json (devEngines.packageManager)`

仓库的 `.husky/pre-commit` 默认调用 `npx lint-staged`。在部分 nvm 环境下，`npx` shim 会被识别为与 `npm` 不同的包管理器，从而触发根 `package.json` 中 `devEngines.packageManager`（要求 `npm >= 11.16.0`）的校验报错。

可选处理方式：

1. 临时跳过 hook 提交：`git commit --no-verify -m "提交说明"`。
2. 修改 `.husky/pre-commit`，将 `npx lint-staged` 替换为 `npm exec --yes -- lint-staged`（改走 `npm` 执行以通过校验）。
3. 在本地 nvm 设置中调整对 `devEngines.packageManager` 的校验行为，或升级 nvm 版本。
