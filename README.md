# Image Translate

面向个人与团队使用的极简 AI 图片视觉本地化工作台，基于 React + TypeScript + Express 构建，服务端纯无状态转发，不落盘任何用户图片。

## 适用场景

- **App Store / 应用商店截图本地化**：保持 UI 排版与视觉风格不变，快速生成多语言商店宣传截图，并支持导出无透明通道的 24-bit RGB PNG（适配 App Store Connect）。
- **跨境电商海报与详情图翻译**：擦除原图文字并无缝修复背景纹理与渐变，输出自然贴合的商品宣传图。
- **产品界面与营销物料多语言适配**：适合需要批量将同一套视觉素材翻译为多国语言的设计、运营与独立开发团队。

## 项目功能

- **单图 / 多图自动工作流**：支持点击上传、拖拽与剪贴板粘贴（PNG / JPG / WEBP），并提供内置示例图片（App Store 截图、电商海报）一键体验；上传 1 张自动进入单图模式，多张自动进入多图批量模式。
- **多语种与快捷预设**：内置 36 种常见出海语言（单批最多同时选择 20 种），支持自定义语言组合预设并本地持久化保存。
- **翻译微调与本地化提示词**：支持添加「不翻译内容」标签（最多 5 个，保留原图拼写与样式）、填写「补充要求」、调节 `1 ~ 4` 路并发请求，并内置繁体中文（`zh-TW`）字形与阿拉伯语 / 希伯来语 / 乌尔都语 RTL 排版提示。
- **精确尺寸与像素对齐**：支持按模型匹配分辨率档位或优先按原图比例/像素直出，可选浏览器端高质量重采样对齐原图宽高并输出 24-bit RGB PNG。
- **对比预览与批量导出**：支持原图缩放查看、结果滑块对比、提示词查看、多图按「原图 × 语种」维度筛选，以及单图下载与按语种分目录的 ZIP 打包导出。
- **本地存储与数据隔离**：API Key 与语言预设保存在 `localStorage`，历史任务与图片保存在浏览器本地 `IndexedDB`，后端不保存任何用户数据。

## 接入模型

| 服务商 | 状态 | 说明 |
| --- | --- | --- |
| **豆包 · 火山方舟（Volcengine Ark · Seedream）** | 默认开启 | 支持拉取账号模型列表、零成本开通状态探测（`1x1` 不生图不扣费）、常用模型补齐与自定义模型名，并按模型动态匹配分辨率档位。 |
| **OpenAI（GPT Image 编辑）** | 代码预留（默认隐藏） | 已完成后端与配置适配，如需在界面启用，可在 [`src/utils/providers.ts`](src/utils/providers.ts) 的 `ENABLED_PROVIDERS` 中添加 `'openai'`。 |
| **Google Gemini（Nano Banana / 原生重绘）** | 代码预留（默认隐藏） | 已完成后端与配置适配，如需在界面启用，可在 [`src/utils/providers.ts`](src/utils/providers.ts) 的 `ENABLED_PROVIDERS` 中添加 `'gemini'`。 |

## 项目结构

```text
├── docs/PRD.md                  # 产品与技术需求文档
├── public/                      # 静态资源（品牌图标与内置示例图片）
├── server/
│   ├── index.js                 # 无状态 Express 后端（纯内存转发）
│   ├── dev.js                   # 前后端联动开发启动脚本
│   └── providers/               # 多服务商适配器（base / doubao / openai / gemini / index）
├── src/
│   ├── App.tsx                  # 主应用状态、队列调度与历史编排
│   ├── types.ts                 # TypeScript 类型定义
│   ├── data/                    # 语种清单与示例图配置
│   ├── utils/                   # 本地历史（IndexedDB）、图片重采样、预设与服务商工具
│   └── components/              # 顶栏、控制栏、画布、滑块对比、弹窗与历史侧栏组件
├── .env.example                 # 服务端环境变量示例
└── package.json
```

## 快速开始

### 环境要求

- Node.js >= 20.0.0

### 1. 安装依赖

```bash
npm install
```

### 2. 配置 API Key（二选一）

- **方式 A（推荐，页面内配置）**：启动应用后点击右上角「设置」，填入火山方舟 ARK API Key，点击「连接并拉取」后保存即可（仅存本地浏览器）。
- **方式 B（服务端环境变量）**：复制 `.env.example` 为 `.env`，并填入 `ARK_API_KEY`：

```bash
cp .env.example .env
```

### 3. 启动运行

开发模式（前端 Vite `http://localhost:5173`，后端 `http://127.0.0.1:3001`）：

```bash
npm run dev
```

生产构建与启动（构建后单端口访问 `http://127.0.0.1:3001`）：

```bash
npm run build
npm start
```
