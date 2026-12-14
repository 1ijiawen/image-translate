# Image Translate

面向个人与团队内部使用的极简 AI 图片翻译工作台：每次上传一张源图，一键并发翻译生成多语种高清版本，支持滑块对比、细节放大查看、同项目增量续生与 ZIP 打包导出。

已完整接入三大主流图像重绘服务商，各服务商凭据与网关地址独立保存、无缝切换：

- **豆包 · 火山方舟（Volcengine Ark · Seedream）**
- **OpenAI（GPT Image 编辑）**
- **Google Gemini（Nano Banana / Gemini 原生重绘）**

## 核心特性

- **多服务商统一工作台（零硬编码预设）**：
  - 左侧服务商切换栏独立保存三家 API Key、Base URL 与所选模型，弹窗内为草稿态，点击「保存配置」才提交生效。
  - 输入 API Key 后实时拉取账号下可用的**图像重绘模型**，按**发布时间倒序 + 同日档位细排（标准/Pro > Flash/Turbo > Lite/Mini）**展示。
  - **火山方舟深度适配**：支持 `/api/v3/models` 分页全量拉取与官方常用型号补齐（如 `doubao-seedream-5-0-lite`），首次连接自动执行零成本开通状态探测（`size: "1x1"`，不生图、不扣费），并提供专属 **「一键检测」** 按钮随时重测全量模型的 `已开通 / 未开通 / 不可用` 状态；探测状态按凭据指纹缓存在本地浏览器。
  - **Google Gemini 发布时间排序**：结合 `models.dev` 动态发布日期（24h 缓存）与内置兜底日期表，新代际正式版自动置顶，预览版统一排在正式版后。
  - 根据所选模型自动动态匹配合法分辨率档位（默认 `1K`；如 Seedream `5.5 / 5.0 Pro / 5.0 Flash` 支持 `1K / 1.5K / 2K`，`5.0 Lite` 支持 `2K / 3K / 4K`，OpenAI `gpt-image` 支持 `1K / 1.5K`，Gemini `Nano Banana 2/3 / 3.x` 支持 `1K / 2K / 4K`）。
- **单阶段精准原生重绘与微调**：
  - 专注新一代原生图像编辑模型单阶段直出，默认无 AI 水印，避免多阶段中转带来的表格串行与额外耗时。
  - 支持「不翻译词（强制保留原拼写与大小写）」与「补充要求（最高优先级执行）」，提示词内自动消除与常规规则的冲突，并保护数字、百分比、金额等关键数据不变。
  - 支持 `1 ~ 4` 路并发请求数调节（默认 `2` 路）以及 `429` 限流友好提示。
- **单图上传、多语种增量续生与画布交互**：
  - 支持点击选择、拖拽上传图片（PNG / JPG / WEBP）；内置 3 张原创多场景测试样例（`product-poster.jpg` 电商海报 / `app-screenshot.jpg` App 商店截图 / `street-photo.jpg` 日语街拍照片）。
  - 支持 36 种常见出海语言多选（最多同时选 20 种），初始不预选；当前项目已生成过的语种带墨青圆点标记，继续选择新语种时增量追加到同一项目与同一条历史记录中。
  - 右侧工作区采用极简 CSS 点阵网格画布；待翻译原图支持页面内 `100% ~ 500%` 滚轮缩放与拖拽平移；结果对比窗支持 `100% ~ 400%` 缩放滑块对比、提示词查看、单图下载与全语种 ZIP 打包导出。
- **服务端无状态与隐私本地隔离**：
  - 批量生成每成功 1 张即实时写入浏览器本地 `IndexedDB` 历史，生成期间提供防误关提示，历史删除/清空支持二次确认。
  - **服务端完全无状态、不落盘任何用户图片**，同事间数据完全隔离。

## 项目结构

```text
├── docs/PRD.md              # 产品与技术需求文档（v1.2）
├── public/samples/          # 快速测试样例图片（product-poster / app-screenshot / street-photo）
├── server/
│   ├── index.js             # 无状态 Express 后端（纯内存转发，不落盘图片）
│   ├── dev.js               # 前后端联动开发启动脚本
│   └── providers/
│       ├── base.js          # 公共提示词构建、分辨率推导、发布时间排序与 TTL 缓存
│       ├── doubao.js        # 火山方舟（Seedream 图生图 + 分页全量发现 + 零成本探测）
│       ├── openai.js        # OpenAI（GPT Image /images/edits + 模型发现）
│       ├── gemini.js        # Google Gemini（Nano Banana 原生重绘 + models.dev 日期排序）
│       └── index.js         # 多服务商统一分发入口
├── src/
│   ├── App.tsx              # 主应用状态、并发队列与项目任务编排
│   ├── types.ts             # TypeScript 类型定义
│   ├── data/                # 语种配置与测试样例清单
│   ├── utils/
│   │   ├── historyDb.ts     # 浏览器本地 IndexedDB 历史持久化
│   │   └── providers.ts     # 服务商元数据、凭据指纹缓存与探测结果合并
│   └── components/          # UI 组件（顶栏、左侧控制栏、画布、对比滑块、配置弹窗与历史抽屉）
├── .env.example             # 服务端多服务商环境变量示例
└── package.json
```

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 配置 API Key（二选一）

- **方式 A（推荐，页面内配置）**：启动后点击右上角「绑定 Key / 设置」，选择服务商（火山方舟 / OpenAI / Gemini），填入 API Key（可按需修改 Base URL），点击「连接并拉取」后保存即可。
- **方式 B（服务端 `.env` 配置）**：复制环境变量模板并按需填入对应服务商密钥（`ARK_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY`）：

```bash
cp .env.example .env
```

### 3. 启动运行

开发环境（前后端热更新，前端 `http://localhost:5173`，后端 `http://127.0.0.1:3001`）：

```bash
npm run dev
```

生产构建与单端口启动（访问 `http://127.0.0.1:3001`）：

```bash
npm run build
npm start
```

> 隐私与存储说明：服务端为**纯无状态转发模式**，不会在服务器硬盘保存任何用户上传的原图、生成结果或历史记录；所有 API Key 与模型状态缓存（`localStorage`）以及历史图片（`IndexedDB`）均仅保存在用户各自的浏览器本地。
