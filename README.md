# 视觉北化 Visual BUCT —「广场」功能原型 Demo

用于展示「视觉北化（[tkjs.buct.edu.cn](https://tkjs.buct.edu.cn)）」新增 **「广场」** 板块的交互与视觉原型，包含「活动招募」与「特邀摄影师」两大模块，支持本地反代全站注入与 GitHub Pages 独立静态预览。

## 在线预览（GitHub Pages）

- 预览地址：<https://impurity61-dotcom.github.io/visual-buct-demo/>
- 独立静态入口：`index.html` + `public/static-photos/*`（已本地缓存视觉北化公开图库真实照片与 Logo，无跨域或校园网依赖）

## 本地反代全站体验

如需在原站完整界面上注入体验「广场」与原站 `首页` / `探索` 无缝切换：

```bash
node server.mjs
```

默认监听 `http://localhost:3456/#square`（可通过 `PORT=8080 node server.mjs` 修改端口）。

## 目录结构

- `index.html`：独立静态预览入口（适配 GitHub Pages）
- `server.mjs`：零依赖 Node 反向代理，自动剥离 CSP、改写本地 Cookie，并注入 `public/*` 资源
- `public/square-data.js`：北化活动招募、特邀摄影师团队与学院数据
- `public/static-photos.js` & `public/static-photos/`：独立静态模式下使用的本地校园影像与元信息
- `public/assets/`：本地缓存的视觉北化站点图标与 Logo
- `public/inject.js` & `public/inject.css`：广场前端逻辑与样式（自动适配独立模式与反代注入模式）
