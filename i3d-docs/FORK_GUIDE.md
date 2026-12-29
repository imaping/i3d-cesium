# Fork 开发与上游同步指南

本文档记录 `imaping/i3d-cesium` 这个 fork 仓库的基线选择、日常开发分支管理，以及上游 CesiumGS/cesium 发布新版本后的同步方式。

## 1. 仓库现状

- 远端 `origin`：`git@github.com:imaping/i3d-cesium.git`（本 fork）
- 上游（upstream）：`https://github.com/CesiumGS/cesium.git`（尚未配置，需要手动添加）
- `main` 当前位于 `27d026f47c`，**不是** 1.148.1 tag 的状态
- `1.148.1` tag 存在（`173f3c0373`），是 `main` 的祖先；`main` 比它多 280 个提交
  （`git describe` 显示 `1.148.1-280-g27d026f47c`）

> 结论：直接把 `main` 当作 1.148.1 使用是不对的。若要基于 1.148.1 修改，请从该 tag 切出自己的开发分支，`main` 保留为上游镜像。

## 2. 基于 1.148.1 tag 开发

```bash
# 1) 接入上游（只需一次）
git remote add upstream https://github.com/CesiumGS/cesium.git
git fetch upstream --tags

# 2) 从 1.148.1 tag 切出自己的开发分支
git switch -c i3d 1.148.1
git push -u origin i3d
```

之后所有自定义改动都在 `i3d`（可再按功能建多个分支）上提交，不要直接改 `main`。

注意：

- 不要直接把 `main` reset 到 `1.148.1`：会改写已推送历史，后续同步上游更麻烦。
- 不要在 detached tag 上直接提交，必须先 `git switch -c` 建分支。

## 3. 上游发布新版本后如何同步

以发布 `1.149` 为例：

```bash
# 1) 拉取上游的新 tag 和分支
git fetch upstream --tags

# 2) 把新版本合入自己的开发分支，按需解决冲突
git switch i3d
git merge 1.149
git push
```

同时把 `main` 同步成上游镜像（二选一）：

```bash
# 本地方式
git switch main
git merge --ff-only upstream/main
git push origin main

# 或：在 GitHub fork 页面点击 "Sync fork"
```

### merge 还是 rebase

- **merge（推荐）**：保留历史与每次冲突解决记录，分支已推送时无需强推。
- **rebase**：历史线性，但已推送后需要 `git push --force-with-lease`；多人协作分支慎用。

## 4. 注意事项

- 第 1 节的状态信息会随提交变化，若很久以后再看，请用 `git describe --tags`、`git log --oneline -1` 重新确认。
- 若 `main` 上有 fork 私有的提交（当前检查没有，均为 CesiumGS 上游提交），不要用 `--ff-only` 同步 `main`，避免同步失败或覆盖私有改动。
- 每次升级前建议先 `git status` 确认工作区干净，再执行 merge。
