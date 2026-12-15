# Image Translate — 网站需求文档（PRD）

> **文档版本**：v1.3  
> **代码仓库**：https://github.com/1ijiawen/image-translate

---

## 一、项目背景

### 1.1 业务痛点
在 App Store / Google Play 应用截图本地化、跨境电商主图及多语种宣传物料制作中，团队经常需要将单张图片或整套应用截图快速翻译为英语、日语、韩语、葡萄牙语、西班牙语、德语、法语、阿拉伯语等数十种语言版本。传统流程存在以下痛点：
- **人工改图成本高**：设计师需逐张抠字、重排版、匹配字体与阴影描边，一套 5~10 张应用截图适配十几个语种耗时极长。
- **比例与格式易出错**：AI 重绘模型直接出图常出现宽高比例漂移、尺寸与商店要求像素不一致、或带 Alpha 透明通道导致 App Store Connect 上传被拒。
- **商业 SaaS 工具受限**：第三方在线工具按张高价收费、界面营销元素冗余，且存在未发布产品截图上传至外部平台的隐私顾虑。

### 1.2 产品定位与目标
打造一款**极简、零营销干扰、面向个人与团队内部高频使用（深度适配 App Store 截图本地化），并开源供社区自部署的 Web 图片翻译工作台**，聚焦「**单图 / 多图自动识别 → 语言快捷预设一键多选 → 并发原尺寸精准重绘 → 原图/译图双端缩放对比与分语种 ZIP 打包导出**」核心闭环：
- **火山方舟主力接入（多服务商架构可扩展）**：前端当前聚焦并启用**豆包 · 火山方舟（Volcengine Ark · Seedream）**，同时在代码层保留 **OpenAI（GPT Image）** 与 **Google Gemini（Nano Banana）** 的完整适配器（可通过 `src/utils/providers.ts` 的 `ENABLED_PROVIDERS` 按需开启）。
- **App Store 级尺寸与格式保障**：服务端向 Seedream 请求精确 `"WIDTHxHEIGHT"` 原图像素（超限时按原比例缩放并在 400 拒绝时自动回退档位），前端默认锁定「与原图同尺寸输出」并自研纯浏览器无损 24-bit RGB PNG（无 Alpha 透明通道）编码。
- **隐私与零运维**：服务端完全无状态、不落盘任何用户图片，所有凭据、语言预设与项目历史均保存在用户各自浏览器本地，多人共用同一部署实例时数据 100% 隔离。

### 1.3 目标用户与典型场景
| 角色 | 典型使用场景 | 核心诉求 |
| :--- | :--- | :--- |
| **海外应用运营 / ASO** | App Store / Google Play 套图本地化 | 批量上传多张截图、按语种预选一次生成、严格对齐原始像素并生成无透明通道 PNG、按语种目录直接导出上传 |
| **跨境电商美工** | 商品主图、详情页卖点图多站点翻译 | 强制保留品牌名/型号/数字百分比不改动、支持最高优先级补充指令、随时点开原图与译图放大核验细节 |
| **个人 / 团队部署者** | 个人本机使用或内网轻量部署分享给同事 | 单仓库一键启动、服务端零磁盘占用、开箱即用 |

### 1.4 范围边界与演进路线
- **当前版本（v1.3 已落地）**：
  - **三栏式专业工作台布局**：左栏「项目历史（`252px/272px`）」、中栏「主工作画布（自适应）」、右栏「翻译配置（`308px/332px`）」+ 顶部全局导航栏（`52px`）+ 真实品牌图标（`public/brand-icon.png` / `favicon.png`）。
  - **单图 / 多图智能双模式**：按拖入或上传的有效图片张数自动切换（1 张 = 单图模式，≥2 张 = 多图模式，均支持最多 20 种目标语言多选）；多图队列内支持继续追加与单张移除，工作区支持「原图 × 语种」双维度筛选、全部时按原图分组展示，以及按语种建子目录 ZIP 打包。
  - **严格图片格式校验**：文件选择器与拖拽/粘贴链路均严格限制为 `PNG / JPG / WEBP`，并对伪造后缀或无法解码的损坏文件拦截报错。
  - **语言快捷预设**：支持在右侧配置栏新建、编辑、删除预设（存于 `localStorage`），点一次预设即可选中整套常用出海语种。
  - **原图精确尺寸请求与 RGB PNG 导出**：火山方舟按原图宽高计算合法 `"WIDTHxHEIGHT"`（`doubao.js` + `base.js`），前端支持「与原图同尺寸输出（完整保留 / 居中裁切）」并默认编码为 24-bit 无 Alpha 通道 PNG。
  - **App Store 截图本地化提示词**：`buildTranslationPrompt` 针对应用截图区分营销大标题与机内 UI 文案、保护设备框架/状态栏、允许长译文在安全区域内微调字号与换行，并针对 `zh-TW`（繁体字形）及 `ar / he / ur`（RTL 从右向左排版）追加专项规则。
  - **全状态原图详情放大与本地存储三级提醒**：无论生成前或生成后，点击右侧源图片卡片均可弹出 `SourceImageLightbox`（`100%~500%` 缩放、拖拽平移、多图前后切换）；结果卡片底部文件名悬停显示完整路径名；IndexedDB 存储超限/达 30 条上限时提供清晰预警与自动清理反馈。
- **规划演进（v1.x+）**：可选接入 File System Access API 本地目录直写（彻底突破浏览器存储配额）；可选重启 OpenAI / Gemini 入口或接入 Qwen-Image-Edit / 私有对象存储（TOS/OSS）。

---

## 二、技术方案

### 2.1 总体架构设计

系统采用 **前后端分离单仓库架构（Vite + React SPA + Express 无状态代理服务）**，服务端仅做 API 鉴权转发、模型目录聚合/缓存、精确尺寸换算与图片流内存转码，不写任何磁盘文件。

```mermaid
flowchart LR
    subgraph Browser["客户端浏览器（用户隔离）"]
        UI["React 19 + Tailwind CSS v4"]
        LS["localStorage\n(凭据 / 模型缓存 / 语言快捷预设)"]
        IDB["IndexedDB\n(单图与多图项目历史, ≤30条)"]
        Canvas["Canvas + RGB PNG 编码器\n(原图尺寸精确对齐, 无Alpha)"]
        ZIP["JSZip\n(单目录 / 按语种分目录打包)"]
    end

    subgraph Server["自部署应用服务 (本机 / Linux / PaaS)"]
        API["Express 无状态服务 :3001\n(纯内存转发, 零磁盘落盘)"]
        Prov["Provider 适配层\n(默认启用 doubao; 保留 openai / gemini)"]
    end

    subgraph Upstream["上游 AI 模型服务"]
        Ark["火山方舟 /api/v3\n(/models + /images/generations)"]
    end

    UI <--> LS
    UI <--> IDB
    UI --> Canvas
    Canvas --> ZIP
    UI <-->|"REST JSON"| API
    API --> Prov
    Prov --> Ark
```

### 2.2 技术栈选型

| 层级 | 技术选型 | 选型理由 |
| :--- | :--- | :--- |
| **前端框架** | React 19 + TypeScript 5.7 + Vite 6 | 类型安全、HMR 响应快、组件状态清晰 |
| **样式与图标** | Tailwind CSS v4 + Lucide React | 原子化样式统一暖石极简工作台规范（`studio-dot-grid`、`studio-modal-enter`） |
| **本地持久化** | 原生 IndexedDB + `localStorage` | 零外部依赖、单/多图项目独立归档、天然多用户隐私隔离 |
| **图像处理与导出** | HTML5 Canvas 多步降采样 + 自研 24-bit RGB PNG 编码 + JSZip | 避免文字缩放锯齿与 Alpha 通道拒审，纯浏览器端打包无服务端 I/O 压力 |
| **后端服务** | Node.js ≥20 + Express 4 + CORS | 原生 `fetch` 与 `AbortSignal.timeout`、纯内存处理 |

### 2.3 核心业务时序（图像翻译与尺寸对齐主流程）

```mermaid
sequenceDiagram
    actor User as 用户
    participant Web as 前端工作台
    participant Srv as Express 无状态后端
    participant Ark as 火山方舟 Seedream
    participant IDB as 浏览器 IndexedDB

    User->>Web: 拖入/上传 1 张或多张图 (自动切单图/多图模式) + 选语种/预设 + 点击「开始翻译」
    Web->>Web: 生成前检查总量 (≥20张显示存储提醒), 按 1~4 路并发调度队列
    loop 每个 (源图 × 目标语言 × 单语种张数) 任务
        Web->>Srv: POST /api/translate-image (含 sourceWidth/sourceHeight/matchSourceSize)
        Srv->>Srv: 计算精确 "WIDTHxHEIGHT" + 构建 App Store 本地化提示词
        Srv->>Ark: POST /images/generations (size="WxH" 或 400 回退档位)
        Ark-->>Srv: 返回译图 URL / Base64
        Srv-->>Web: 返回 {id, outputUrl, size, requestedSize, sizeMode, prompt, durationMs}
        opt 开启「与原图同尺寸输出」
            Web->>Web: alignImageToExactSize 多步重采样 + 编码 24-bit 无透明通道 RGB PNG
        end
        Web->>IDB: 实时合并写入当前项目 HistoryTask (超配额或超30条清理时弹出提醒)
        Web->>User: 实时渲染结果卡片
    end
```

### 2.4 模型发现、尺寸策略与排序机制

- **前端可见服务商控制（`src/utils/providers.ts`）**：
  - `ENABLED_PROVIDERS = ['doubao']` 控制设置弹窗仅暴露火山方舟；若本地缓存了历史服务商配置，加载时自动回退到火山方舟凭据。
- **火山方舟模型发现与探测（`server/providers/doubao.js`）**：
  - 支持 `GET /api/v3/models` 分页全量拉取并补齐常用型号（如 `doubao-seedream-5-0-lite`），首次连接执行 5 并发零成本探测（`size: "1x1"`），区分 `已开通` / `待确认` / `未开通` / `不可用`，支持「一键检测」强制重测。
  - 排序规则：`已开通 > 待确认 > 未开通 > 不可用` → 发布日期倒序 → 正式版 > 预览版 → 档位（标准/Pro > Flash/Turbo > Lite/Mini）。
  - 服务端 6 小时模型列表缓存 + 24 小时探测缓存；前端 `localStorage` 按凭据指纹缓存探测状态。
- **火山方舟自定义像素尺寸计算（`server/providers/base.js` `resolveSeedreamPixelSize`）**：
  - 按型号支持最低/最高分辨率档位推导像素上下限（3.0 下限 `512×512`；最低 1K/1.5K 型号下限 `1280×720`；最低 2K 型号下限 `2560×1440`；上限按最高支持档位平方，宽高比 `[1/16, 16]`）。
  - 开启「与原图同尺寸输出」且原图像素在合法区间内时，直接请求原图精确 `"WIDTHxHEIGHT"`；超出范围则等比缩放到合法范围内；若模型返回 400 尺寸报错则自动降级为档位字符串（如 `"2K"`）重试。
- **OpenAI / Gemini 代码保留**：`server/providers/openai.js`（含横竖屏分辨率映射）与 `gemini.js`（含 `models.dev` 24h 日期排序）均保留在后端与分发入口中，便于后续启用。

### 2.5 后端 REST API 契约

| 接口路径 | 方法 | 用途 | 关键输入 / 输出 |
| :--- | :---: | :--- | :--- |
| `/api/health` | `GET` | 探活与无状态校验 | 返回 `{ ok: true, stateless: true }` |
| `/api/config` | `GET` | 获取默认配置与 Provider 目录 | 返回 `serverKeys`（布尔值，不暴露明文）、默认 Base URL / 模型与服务商目录 |
| `/api/models` | `POST` | 动态拉取指定服务商图像模型列表 | 入参 `provider/apiKey/baseUrl/probe/forceRefresh`；返回 `imageModels`、`allModels` |
| `/api/models/probe` | `POST` | 批量零成本探测模型开通状态（火山方舟） | 入参 `provider/apiKey/baseUrl/imageModelIds/forceRefresh`；5 并发返回各模型 `availability` |
| `/api/test-connection` | `POST` | 验证 API Key 连通性 | 复用对应服务商模型拉取校验鉴权 |
| `/api/test-image-model` | `POST` | 检测单个图像模型可用/开通状态 | 火山方舟发 `size: "1x1"` 零成本探测；返回 `available / not_open / unavailable` |
| `/api/translate-image` | `POST` | 单张目标语种图片翻译 | 入参 `provider/imageModel/imageDataUri/targetLanguage/resolution/sourceWidth/sourceHeight/matchSourceSize/keepWords/customPrompt`；返回 `outputUrl(Data URI)`、`size`、`requestedSize`、`sizeMode`、`prompt`、`model`、`durationMs` |

### 2.6 数据存储与安全策略
- **API Key 与预设安全**：凭据与语言快捷预设分别保存在浏览器 `localStorage`（`image-translate-studio:settings:v1`、`image_translate_lang_presets_v1`）；也支持服务端 `.env` 注入 `ARK_API_KEY`（前端不可见明文）。
- **草稿态隔离**：在「API 与模型配置」弹窗内修改 Key 或切换模型为草稿态，点击「保存配置」才生效。
- **本地历史与配额提醒（`src/utils/historyDb.ts`）**：
  - 服务端 0 落盘；历史项目存于浏览器 IndexedDB（`image-translate-local-db`），最多保留 30 条项目记录。
  - 若浏览器配额不足，自动分批清理最早历史并重试保存；`saveHistoryTask` 返回 `{ items, prunedForQuotaCount, prunedForLimitCount }`，前端按单项目去重弹出明确 Toast 告知清理条数或超限警告。

### 2.7 部署方法

- **环境要求**：Node.js ≥ 20。
- **本地构建与启动**：
  ```bash
  git clone https://github.com/1ijiawen/image-translate.git
  cd image-translate
  npm install
  npm run build
  npm start
  ```
- **运行说明**：默认监听 `0.0.0.0:3001`（可通过环境变量 `PORT`、`HOST` 覆盖）；日常二次开发使用 `npm run dev`（前端 Vite 热更新 `http://localhost:5173`，后端 `http://127.0.0.1:3001`）。

---

## 三、多级信息架构（IA）

### 3.1 站点三栏工作台架构图

```mermaid
flowchart TD
    Root["Image Translate 工作台"]

    Root --> L1_Top["1. 顶部全局导航栏 (52px)"]
    Root --> L1_Left["2. 左侧项目历史栏 (252px/272px, 可收起)"]
    Root --> L1_Main["3. 中央主工作画布 (自适应)"]
    Root --> L1_Right["4. 右侧翻译配置栏 (308px/332px)"]
    Root --> L1_Overlay["5. 浮层弹窗与抽屉"]

    L1_Top --> T1["真实品牌图标 + Studio 徽标 + 历史栏折叠 + 新建复位"]
    L1_Top --> T2["模型快捷切换器 (状态灯 + 模型ID + 分辨率)"]
    L1_Top --> T3["移动端历史入口 + 设置入口"]

    L1_Left --> H1["当前草稿指示 (单图 / 多图标签)"]
    L1_Left --> H2["本地项目列表 (≤30条, 单图/多图标签, 二次确认删除/清空)"]

    L1_Main --> M1["状态1：空状态入口 (Brand Icon + 单/多图自动切换提示 + 上传/配置按钮)"]
    L1_Main --> M2["状态2：待翻译原图预览 (多图队列切换条 + 500% 缩放平移 + 移除)"]
    L1_Main --> M3["状态3：翻译结果网格 (原图×语种双筛选 + 全部分组展示 + 按语种分目录ZIP)"]

    L1_Right --> S1["模式切换 (单图模式 / 多图模式)"]
    L1_Right --> S2["源图片区 (点击放大查看详情 / 多图添加与移除)"]
    L1_Right --> S3["目标语言区 (快捷预设条 + 11常用胶囊 + 更多语言 + 已生成标记)"]
    L1_Right --> S4["输出参数 (动态分辨率 + 单语种张数 + 同尺寸锁定/对齐方式 + 2K建议)"]
    L1_Right --> S5["翻译微调选项 + 批量存储预警 + 开始翻译 CTA"]

    L1_Overlay --> O1["API 与模型配置弹窗 (火山方舟 Key / Base URL / 模型筛选与一键检测 / 并发 1~4 路)"]
    L1_Overlay --> O2["全部目标语言弹窗 (36种语言搜索与多选)"]
    L1_Overlay --> O3["语言预设管理弹窗 (新建 / 编辑 / 删除 / 应用)"]
    L1_Overlay --> O4["原图详情缩放弹窗 (100%~500%缩放平移 + 多图左右切换)"]
    L1_Overlay --> O5["高清放大与对比弹窗 (400%缩放 + 滑块对比 + 提示词面板)"]
    L1_Overlay --> O6["移动端历史抽屉 (单图/多图标签 + 恢复/删除/清空)"]
```

### 3.2 多级功能模块规格表

| 一级模块 | 二级模块 | 三级功能与交互规则 |
| :--- | :--- | :--- |
| **顶部导航栏** | 品牌与导航控制 | 展示 `brand-icon.png` + `Image Translate` + `Studio` 徽标；桌面端支持折叠/展开左侧历史栏；有源图或结果时显示「新建」复位按钮 |
| | 模型快捷切换 | 状态灯（墨青=已开通 / 红色=未开通或不可用 / 琥珀=未配 Key）；下拉菜单展示模型 ID、支持分辨率与开通状态 |
| | 设置与历史 | 「设置」唤出配置弹窗；移动端提供「历史」按钮唤出抽屉 |
| **左侧项目历史栏** | 历史卡片与草稿 | 展示当前草稿及历史任务；每条均标注 `单图` 或 `多图` 标签，显示语种胶囊、张数、分辨率与时间；支持单条删除与全部清空（均带二次确认） |
| **右侧翻译配置栏** | 模式与源图片 | 顶部 `单图模式 / 多图模式` 切换；上传/拖入 1 张自动切单图、≥2 张自动切多图；点击源图卡片（或列表项/放大镜）打开 `SourceImageLightbox` 查看原图详情 |
| | 快捷预设与语言 | 上方为「快捷预设」面板（支持`+ 存为预设`、`+ 新建`、`管理`及直接点击编辑/应用）；下方为 11 常用语种 + `+ 更多语言`（共 36 种，最多选 20 种），已生成语种带墨青圆点 |
| | 输出参数与微调 | 分辨率默认 `1K` 动态适配；单语种张数 `1~4`；「与原图同尺寸输出」默认开启（支持 `完整保留` / `居中裁切`，大图选 1K 时提示切至 2K）；折叠面板提供不翻译词与补充要求；`≥20张` 时底部显示存储清理预警 |
| **中央主工作画布** | 空状态与预览 | 空状态为方格底纹 + 品牌图标 + 引导操作按钮；预览态支持多图切换条及 `100%~500%` 滚轮缩放与拖拽平移，全状态均支持直接拖入新图自动切换模式 |
| | 结果网格与导出 | 顶部提供「原图」+「语种」双排筛选（单图模式仅语种筛选）；多图且全部展示时按原图分组；结果卡片底部文件名悬停 `title` 显示全名，支持单张重绘/对比/下载；多图多语种时 ZIP 自动按语种建子目录 |
| **浮层弹窗** | 原图 / 对比 / 预设弹窗 | 统一使用 `studio-modal-enter` 动效与 `#18181B` 半透明模糊遮罩；原图弹窗支持 `100%~500%` 缩放及 `←/→` 切图；对比窗支持 `100%~400%` 缩放滑块及提示词面板 |

---

## 四、设计稿与界面规范

### 4.1 视觉风格定义
采用面向专业效率工具的 **「暖石极简工作台（Warm Stone Studio）」** 风格：低干扰、高对比、三栏对称、强信息密度。

### 4.2 Design Tokens（设计规范）

| 类别 | Token / 场景 | 数值 | 说明 |
| :--- | :--- | :--- | :--- |
| **色彩体系** | 画布底色 | `#F4F4F2` + `24px` 线框网格（`rgba(24,24,27,0.045)`） | 柔和暖灰配建筑坐标网格，长时间审图不刺眼 |
| | 卡片 / 面板表面 | `#FFFFFF` / 次级底色 `#FAFAF8` | 纯白容器配合 `1px solid #E5E5E0`（弹窗 `border-[#E2E2DC]`） |
| | 主按钮 / 核心文字 | `#18181B`（hover `#27272A`） | 深碳黑，高对比强调主行动点 |
| | 品牌选中 / 状态强调 | `#0F766E`（浅底 `#F5FAF9` / `teal-50`） | 墨青色，用于选中态、已生成圆点、开通状态与打包导出按钮 |
| | 次级文本 / 辅助图标 | `#52524E` / `#71717A` / `#A1A1AA` | 清晰区分正文、元信息与占位符 |
| | 警告 / 错误 | `amber-50/500/800` / `rose-50/600` | 存储预警、未开通与接口报错反馈 |
| **布局尺寸** | 顶部栏高度 | `52px` | 固定吸顶，单行轻量 |
| | 左侧历史 / 右侧配置栏 | 左 `252px/272px` · 右 `308px/332px` | 桌面端独立滚动，CTA 吸底 |
| | 主画布网格 | `1 / 2 / 3` 列响应式 | `xl:2列`、`2xl:3列`，卡片间距 `16px` |
| **圆角、动效与字体** | 容器 / 控件圆角 | 弹窗 `16px` / 卡片 `12px` / 控件 `8px` | 统一精致微圆角，统一徽标内边距 `px-1.5 py-0.5` |
| | 弹窗动效 | `studio-modal-enter`（`0.19s` 缩放位移缓动） | 全部居中弹窗统一使用，支持 `prefers-reduced-motion` |
| | 字体族 | 系统中文无衬线 + 等宽字体（`JetBrains Mono` / `SFMono-Regular` / `Consolas`） | 尺寸、模型 ID、耗时、计数统一等宽 `tabular-nums` |

---

## 五、验收标准

### 5.1 功能验收清单

| 编号 | 模块 | 验收项 | 预期结果（通过标准） |
| :--- | :--- | :--- | :--- |
| **F-01** | 网站基础与品牌 | 页面标题、图标与布局 | 标签页显示 `Image Translate` 与 `favicon.png`，顶栏与首页展示 `brand-icon.png`；三栏布局无横向滚动条、无控制台报错 |
| **F-02** | 模型配置 | 火山方舟全量发现与一键检测 | 首次连接自动分页拉取图像模型并零成本探测；支持「一键检测」重测全量模型开通状态并按凭据指纹本地缓存；弹窗修改点取消不污染主状态 |
| **F-03** | 尺寸与分辨率 | 动态档位与精确像素请求 | 默认 `1K` 随模型联动；开启「与原图同尺寸输出」时后端按范围请求精确 `"WxH"`，前端重采样对齐并输出无透明通道 24-bit RGB PNG |
| **F-04** | 上传与模式切换 | 格式限制与单/多图自动切换 | 仅接受 `PNG / JPG / WEBP` 且校验可解码宽高；拖入/上传 1 张自动切「单图模式」，≥2 张自动切「多图模式」；多图预览态拖图追加进队列 |
| **F-05** | 语言与快捷预设 | 预设增删改查与多选 | 支持新建、编辑、删除与一键选中语言预设（最多 20 种）；单图与多图模式均支持多语种与快捷预设 |
| **F-06** | 图片翻译 | App Store 提示词与并发 | 按 1~4 路并发生成；提示词包含 App Store UI/标题保真、防溢出排版与 `zh-TW`/RTL 专项规则；支持不翻译词与最高优先级补充要求 |
| **F-07** | 画布查看与对比 | 原图详情与结果对比 | 生成前后点击右侧源图均可打开 `SourceImageLightbox`（`100%~500%` 缩放与多图切换）；多图多语种结果支持原图×语种双筛选与按原图分组；结果卡片底部文件名悬停显示完整名称；对比窗支持 `100%~400%` 滑块与提示词查看 |
| **F-08** | 导出、历史与存储 | ZIP、单/多图历史与清理提醒 | 多图多语种 ZIP 自动按语种分目录；左侧历史显示 `单图`/`多图` 标签，点击完整还原；批量 `≥20` 张预警，发生配额或 30 条上限清理时明确 Toast 提示 |

### 5.2 非功能与部署验收

| 编号 | 维度 | 验收标准 |
| :--- | :--- | :--- |
| **N-01** | 服务端零落盘 | 连续生成多批图片后，服务器项目目录无 `outputs/`、`data/` 文件产生；`/api/health` 返回 `{"ok":true,"stateless":true}` |
| **N-02** | 构建验证 | `npm run build`（`tsc -b && vite build`）零错误，产物可由 `npm start` 正常托管 |
| **N-03** | 仓库代码卫生 | `.env`、`node_modules/`、`dist/`、`/data/`、`/outputs/`、`*.tsbuildinfo` 均未进入 Git 版本库，无明文密钥泄露 |
