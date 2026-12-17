# Image Translate — 产品与技术需求文档（PRD）

> **文档版本**：v2.0  
> **代码仓库**：https://github.com/1ijiawen/image-translate

---

## 一、项目背景与产品定位

### 1.1 业务痛点
在 App Store / Google Play 应用截图本地化、跨境电商主图及多语种宣传物料制作中，团队经常需要将单张图片或整套应用截图快速翻译为英语、日语、韩语、葡萄牙语、西班牙语、德语、法语、阿拉伯语等数十种语言版本。传统流程与纯端到端生图方案存在以下痛点：
- **人工改图耗时极高**：设计师需逐张抠字、重排、匹配字体与描边阴影，一套 5~10 张截图适配 10+ 语种成本巨大。
- **直接图生图翻译腔重且字号漂移**：仅靠图像模型直接翻译，容易出现生硬直译、错字漏字、同一套截图字号忽大忽小、阿拉伯语等 RTL 语言正字法与双向符号错乱等问题。
- **比例与格式容易拒审**：输出图尺寸漂移、未按原图格式输出，或 PNG 带有 Alpha 透明通道导致 App Store Connect 上传失败。
- **隐私与多用户部署顾虑**：未发布产品截图不适合上传至第三方 SaaS 留存，同时团队内网自部署需要零运维与账号数据隔离。

### 1.2 产品定位与目标
打造一款**极简、零营销干扰、专注豆包 · 火山方舟（Volcengine Ark）双模型协同的 Web 视觉本地化工作台**，围绕「**单/多图上传 → VLM 全图提取与母语意译 → 可选人工核对锁词 → Seedream 精准原位重绘 → 置灰筛选与多维度 ZIP 打包导出**」核心闭环：
- **统一 VLM + Seedream 锁词重绘链路**：全量走「视觉分析模型（VLM）提取文案与产品语境 → LLM 批量母语意译并拉齐套图标题长度 → 可选人工校对 → Seedream 逐字锁词重绘」流程，适配竖版/横版应用截图、海报、多卡片等任意版式。
- **App Store 级像素与格式保障**：后端根据原图宽高与所选分辨率档位计算合法 `"WIDTHxHEIGHT"`（超限等比缩放、400 拒绝自动回退档位）；前端默认锁定「与原图同尺寸输出」，并自动跟随每张原图的格式输出（PNG 编码为无 Alpha 通道的 24-bit RGB PNG，JPG / WebP 原样匹配导出）。
- **无状态与本地隐私隔离**：Express 后端纯内存转发、0 磁盘落盘；API Key、模型探测缓存、语言预设保存在 `localStorage`，项目历史与图片二进制存入浏览器 `IndexedDB`，多人共享同一部署实例 100% 数据隔离。

### 1.3 目标用户与典型场景

| 角色 | 典型使用场景 | 核心诉求 |
| :--- | :--- | :--- |
| **海外应用运营 / ASO** | App Store / Google Play 整套应用截图多语种本地化 | 批量上传整套截图、一键应用语言预设、生成前人工核对关键标题译文、严格对齐原始像素并生成无透明通道 PNG、按语种或按原图目录打包导出 |
| **跨境电商美工 / 增长设计** | 商品主图、卖点海报多站点翻译 | 补充要求自由输入、局部文案精准替换且背景无痕修复、不满意的卡片置灰排除导出或原地/新建单图重绘 |
| **个人 / 团队自部署者** | 本机高频使用或内网单实例共享 | 单仓库一键启动、服务端零落盘零数据库维护、真实浏览器存储空间实时可视化 |

---

## 二、核心技术架构

### 2.1 总体架构

系统采用 **Vite + React 19 SPA + Express 无状态代理服务** 单仓库架构，完整链路如下：

```mermaid
flowchart LR
    subgraph Browser["客户端浏览器（用户完全隔离）"]
        UI["React 19 + Tailwind CSS v4"]
        LS["localStorage\n(ARK凭据 / 模型缓存 / 语言预设)"]
        IDB["IndexedDB\n(项目历史元数据 + 图片Blob分离存储)"]
        Canvas["HTML5 Canvas\n(同尺寸多步重采样 / 24-bit RGB PNG / JPG / WebP)"]
        ZIP["JSZip\n(按语种 / 按原图分目录打包)"]
    end

    subgraph Server["Express 无状态代理服务 (:3001)"]
        API["REST API 网关\n(纯内存转发，0磁盘写入)"]
        Prompt["提示词引擎 (base.js)\n(提取 / 意译 / 锁词清洗 / 重绘 / RTL与繁中规则)"]
        Doubao["火山方舟适配器 (doubao.js)\n(模型发现 / 零成本探测 / Chat JSON / Seedream)"]
    end

    subgraph Upstream["豆包 · 火山方舟 (/api/v3)"]
        VLM["视觉分析模型\n(Doubao-Seed 2.2 / 2.1 / 2.0 / 1.8 等)"]
        IMG["图像重绘模型\n(Doubao-Seedream 5.5 / 5.0 / 4.5 / 4.0)"]
    end

    UI <--> LS
    UI <--> IDB
    UI --> Canvas
    Canvas --> ZIP
    UI <-->|"REST JSON"| API
    API --> Prompt
    API --> Doubao
    Doubao --> VLM
    Doubao --> IMG
```

### 2.2 技术栈选型

| 层级 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| **前端框架** | React 19 + TypeScript 5.7 + Vite 6 | 强类型约束、开发热更新、同步状态提交（`commitResults` 规避 React 19 批处理竞态） |
| **样式与图标** | Tailwind CSS v4 + Lucide React | 清新薄荷绿 AI 工作台（Airy Mint Studio）视觉体系 |
| **本地持久化** | `IndexedDB`（任务元数据与 Blob 分表） + `localStorage` | 取消硬性条数上限，接入 `navigator.storage.estimate()` 实时显示空间并在 `QuotaExceededError` 时自动按最早项目清理 |
| **图像处理与打包** | HTML5 Canvas 多步降采样 + 自研 24-bit RGB PNG 编码 + JSZip | 自动匹配原图格式（PNG/JPG/WebP），浏览器端纯内存打包 |
| **后端服务** | Node.js ≥ 20 + Express 4 + CORS | 原生 `fetch` + `AbortSignal.timeout`，6h 模型列表缓存 + 24h 探测缓存 |

### 2.3 核心业务时序（VLM 锁词重绘主链路）

```mermaid
sequenceDiagram
    actor User as 用户
    participant Web as 前端工作台
    participant Srv as Express 无状态后端
    participant VLM as 火山方舟 VLM
    participant Seed as 火山方舟 Seedream
    participant IDB as 浏览器 IndexedDB

    User->>Web: 上传 1~N 张源图 + 选目标语言/补充要求 + 点击「开始翻译」
    Web->>Srv: POST /api/extract-texts (按源图缓存，已提取直接复用)
    Srv->>VLM: 提取全部可见文案、语义角色、产品语境与保留标记
    VLM-->>Web: 返回 appContext + textItems[]
    Web->>Srv: POST /api/translate-texts (按语种缓存，仅增量翻译新增语种，每5语种分块并发；多图模式传 multiImageMode=true)
    Srv->>VLM: 批量母语意译；顶部两行标题严格两行并居中，多图模式拉齐整套标题结构、长度与字体层级
    VLM-->>Web: 返回 translations[langCode][itemId]

    opt 关闭「生成前 AI 自动确认」（默认开启，跳过此步）
        Web->>User: 弹出 CopyReviewModal（原图×语种二级筛选、改译文、切保留原文、单语种重译）
        alt 用户取消弹窗
            User-->>Web: 关闭弹窗（保留草稿与翻译缓存，不写空历史，再次点生成免重译）
        else 用户确认生成
            User-->>Web: 提交最终译文与保留词清单
        end
    end

    Web->>Web: 按 1~4 路并发调度队列，每张卡冻结生成快照参数（方案 A）
    loop 每个 (源图 × 语种) 任务
        Web->>Srv: POST /api/translate-image (含 lockedPlan、sourceWidth/Height、matchSourceSize、multiImageMode)
        Srv->>Srv: sanitizeLockedPair 清洗 + 组装锁词提示词（多图模式追加统一字体约束）+ 计算合法 "WIDTHxHEIGHT"
        Srv->>Seed: POST /images/generations (400 尺寸报错自动回退档位，429 不自动重试)
        Seed-->>Srv: 返回生成图并内存转为 Data URI
        Srv-->>Web: 返回 {id, outputUrl, size, requestedSize, sizeMode, prompt, model, durationMs}
        Web->>Web: 按原图格式编码（PNG 无 Alpha / JPG / WebP）并按需对齐原图精确像素
        Web->>IDB: 实时落库当前项目快照并刷新剩余本地空间统计
        Web->>User: 渲染结果卡片
    end
```

### 2.4 模型发现、排序与默认选型策略

- **动态发现与零成本探测（`server/providers/doubao.js`）**：
  - 分页拉取 `GET /api/v3/models`，同时分类图像重绘模型（Seedream 系列）与视觉分析模型（Doubao-Seed / Vision 等），并补齐常用基础模型。
  - 支持 5 并发零成本探测（图像模型发 `size: "1x1"`，视觉模型发 `max_tokens: 1`）判定 `已开通 / 待确认 / 未开通 / 不可用`，支持「一键检测」强制刷新。
  - **展示排序**：按可用分组（`已开通 > 待确认 > 未开通 > 不可用`）→ **发布时间最新优先**（日期后缀 / `created` 倒序）→ 正式版优先 → 档位排序。
- **默认模型选择优先级（`src/utils/providers.ts`）**：
  - 图像模型优先自动选中已开通的高性价比主力型号（`seedream-5-0-flash` / `5-5` 等）。
  - 视觉分析模型按速度与成本平衡优先级自动选中（`doubao-seed-2-2-lite > 2-1-lite > 2-0-lite > 2-0-mini > 2-2-turbo > 2-1-turbo > 2-0-pro > 2-1-pro > 1-8 > 1-6-flash` 等）。
- **模型元数据与参考信息**：前端内置火山方舟 Seedream 与 Doubao-Seed 视觉模型的官方标签、支持分辨率、单张参考价 / Token 参考价、IPM 限流与上下文窗口，悬停展示适用建议。

### 2.5 后端 REST API 契约

| 接口路径 | 方法 | 用途 | 核心请求 / 返回 |
| :--- | :---: | :--- | :--- |
| `/api/health` | `GET` | 探活与无状态校验 | `{ ok: true, stateless: true }` |
| `/api/config` | `GET` | 获取服务端默认配置 | `hasServerApiKey`（布尔值，不暴露明文）、`defaults`、`provider` |
| `/api/test-connection` | `POST` | 验证 ARK API Key 连通性 | 入参 `apiKey/baseUrl`；返回连通状态 |
| `/api/models` | `POST` | 拉取图像与视觉模型目录 | 入参 `apiKey/baseUrl/probe/forceRefresh`；返回 `imageModels`、`visionModels`、`allModels`（6h 缓存） |
| `/api/models/probe` | `POST` | 批量零成本探测模型开通状态 | 入参 `imageModelIds/visionModelIds/forceRefresh`；5 并发探测（24h 缓存） |
| `/api/test-image-model` | `POST` | 探测单个图像模型开通状态 | 发 `size: "1x1"` 零成本探测；返回 `availability` |
| `/api/test-vision-model` | `POST` | 探测单个视觉模型开通状态 | 发极小测试请求；返回 `availability` |
| `/api/extract-texts` | `POST` | VLM 提取图片全部可见文案 | 入参 `visionModel/imageDataUri`；返回 `appContext`、`textItems[]`、`model`、`durationMs` |
| `/api/translate-texts` | `POST` | LLM 批量意译提取文案 | 入参 `visionModel/items/targetLanguages/customPrompt/appContext/multiImageMode`；返回 `translations`、`model`、`durationMs` |
| `/api/translate-image` | `POST` | Seedream 锁词重绘单张译图 | 入参 `imageModel/imageDataUri/targetLanguage/resolution/sourceWidth/sourceHeight/matchSourceSize/customPrompt/lockedPlan/multiImageMode`，以及程序化标题叠加时的可选 `programmaticHeadlineSources`；返回 `outputUrl(Data URI)`、`size`、`requestedSize`、`sizeMode`、`prompt`、`model`、`durationMs` |
| `/api/inspect-image` | `POST` | VLM 双图对比自动质检译图 | 入参 `visionModel/sourceImageDataUri/outputImageDataUri/targetLanguage/lockedPlan/customPrompt`；返回 `passed`、`summary`、`issues[]`、`model`、`durationMs` |

---

## 三、多级信息架构（IA）与交互规格

### 3.1 工作台三栏布局

```mermaid
flowchart TD
    Root["Image Translate Studio"]

    Root --> Top["1. 顶部全局导航栏 (52px)"]
    Root --> Left["2. 左侧项目历史栏 (252px/272px, 可折叠)"]
    Root --> Main["3. 中央主工作画布 (自适应)"]
    Root --> Right["4. 右侧翻译配置栏 (308px/332px)"]
    Root --> Modal["5. 浮层弹窗与抽屉"]

    Top --> T1["品牌图标 + Studio 徽标 + 历史栏折叠 + 新建项目"]
    Top --> T2["图像模型快捷切换器 (状态灯 + 模型ID + 下拉列表)"]
    Top --> T3["移动端历史入口 + 设置按钮"]

    Left --> L1["当前草稿项 + 历史项目列表 (单图/多图标签、张数、失败数、时间、二次确认删除/清空)"]
    Left --> L2["底部本地存储状态栏 (已用空间 / 剩余空间 + 进度条)"]

    Main --> M1["状态1：空状态 (拖拽上传 + 配置引导)"]
    Main --> M2["状态2：原图预览 (多图切换条 + 100%~500% 缩放平移 + 移除)"]
    Main --> M3["状态3：翻译结果画布 (原图×语种筛选 + 质检/导出状态筛选 + 重试全部失败 + 打包下载下拉 + 卡片网格)"]

    Right --> R1["模式切换 (单图模式 / 多图模式) + 源图片缩略区 (上传后显示)"]
    Right --> R2["目标语言 (快捷预设 + 11常用语种 + 更多语言共36种，最多20种)"]
    Right --> R3["输出参数 (动态分辨率 + 智能分辨率建议 + 同尺寸输出/对齐方式)"]
    Right --> R4["生成流程 (生成前AI自动确认 + 生成后AI自动质检开关) + 补充要求 (自由文本 + 0/500字数统计)"]
    Right --> R5["智能前置提示 (50 IPM 大批量提示 / 真实剩余空间预警) + 开始翻译 CTA"]

    Modal --> O1["API 与模型配置弹窗 (图像重绘/视觉分析双Tab + 一键检测 + 并发1~4路)"]
    Modal --> O2["生成前译文核对弹窗 (原图×语种二级筛选 + 编辑/保留原文/重译 + 草稿缓存)"]
    Modal --> O3["语言预设 / 全部语言弹窗"]
    Modal --> O4["原图缩放弹窗 (500%) / 译图滑块对比弹窗 (400% + 提示词面板) / 移动端历史抽屉"]
```

### 3.2 核心功能模块规格表

| 一级模块 | 二级模块 | 交互与业务规则 |
| :--- | :--- | :--- |
| **顶部导航栏** | 品牌与快捷切换 | 展示 `brand-icon.png` + `Image Translate Studio`、左侧栏折叠、新建复位；右侧提供图像模型快捷下拉（带开通状态灯）及「设置」按钮 |
| **左侧项目历史栏** | 项目管理与空间监控 | 取消 30 条硬限制；每条历史标注 `单图`/`多图`、语种、成功/总张数与未成提示；删除当前项目自动复位到初始空状态；底部实时展示浏览器本地空间 `已用 / 剩余` 与容量条 |
| **右侧翻译配置栏** | 源图与模式 | 严格校验 `PNG / JPG / WEBP` 及可解码像素；上传/拖入 1 张自动切单图、≥2 张自动切多图，多图生成时仅剩 1 张自动转单图；点击缩略图随时弹出 `SourceImageLightbox` 查看大图 |
| | 语言与输出参数 | 36 种出海语言（单批最多 20 种）+ 快捷预设；分辨率按模型联动并按原图总像素智能提示切至 `1.5K`/`2K`；「与原图同尺寸输出」开启时支持 `完整保留`/`居中裁切`，关闭时提示「输出尺寸可能与原图不一致」；导出格式自动与原图一致（无独立格式开关） |
| | 生成流程与补充要求 | 「生成前 AI 自动确认」默认开启（跳过人工审核，由 VLM 自动意译并锁词直接出图），关闭后在 VLM 意译后先弹窗人工审核、确认再送生图；「生成后 AI 自动质检」默认开启（显示「出图后由视觉模型复核，不通过自动置灰并提示原因」），每张出图在后台 3 路异步调用 VLM 对比原图与锁词清单，未通过自动置灰并提示原因，关闭后则不额外调用视觉模型质检；「补充要求」独立展示，提供自由文本输入框及 `0/500` 字数统计 |
| | 上下文预警 | 仅在选用低限流模型（50 IPM）且本批生成数 `≥ 25` 张时提示降并发或切 Flash；仅在浏览器真实剩余空间 `< 120 MB` 或预计占用 `≥ 70%` 剩余空间时提示存储风险 |
| **生成前译文核对弹窗** | 二级筛选与缓存 | 多图时顶部第一排为「原图（全部 + 缩略图）」、第二排为「语种（全部 + 各语种）」；支持逐条编辑译文、切换「保留原文」、按当前语种一键「重译」；无论确认或取消均保留编辑草稿，取消后再次点击生成直接复用已翻译缓存，不重复计费，也不产生空历史 |
| **中央结果画布** | 结果卡片规范 | 顶部 `h-10` 固定展示 `语种 原生名`、输出像素、耗时与置灰/恢复按钮；底部 `h-11` 固定展示真实导出文件名与操作区，确保成功/失败/加载态棋盘严格对齐 |
| | 卡片置灰排除导出 | 支持手动点击卡片右上角隐藏图标置灰，或由 AI 质检未通过自动置灰（默认排除）：整块预览区覆盖灰雾磨砂遮罩、卡片外框改浅灰虚线、文件名加删除线；AI 质检未通过时浮层展示总结与问题清单（无序列表），大图对比弹窗顶部展示单行质检摘要与「查看明细」无序列表；**置灰状态下仍允许点击看图、「对比」与「重新生成」，仅禁用单独「下载」并在批量打包下载时自动跳过**，可随时点击「恢复导出」；手动恢复的 AI 质检未通过卡片以琥珀色提示「已恢复导出 · AI 原提示」，可重新纳入打包，恢复或再次排除的状态持久保存至 IndexedDB |
| | 质检状态筛选 | 工具栏第三行提供 3 个筛选按钮及实时数量：全部 / 质检通过 / 质检未通过，可与原图、语种筛选叠加；右侧单独提示「打包下载已排除 N 张」；筛选只控制卡片显示，不改变 ZIP 规则与内容；无匹配结果时展示说明与「重置全部筛选」按钮 |
| | 参数冻结与重绘重试 | **方案 A（参数快照冻结）**：每张卡生成时冻结其 `customPrompt / matchSourceSize / sizeFitMode`；单卡「立即重新生成」与失败卡「重试 / 重试全部失败」均严格沿用原冻结参数（错误重试仅读取当前设置里的模型与并发），不受右侧栏新修改影响；「重新生成 ▾」第二项为「新建单图项目重新生成」，带原图与冻结参数打开全新单图草稿等待确认，不自动开始；429 限流不自动重试，由用户手动点「重试」或「重试全部失败」 |
| | 失败态适配 | 错误文案区限制最大高度并支持滚动（防溢出）；`ModelNotOpen` 仅展示「切换模型 + 重试」两个按钮；`429` 展示「调整并发 + 重试」；无换模型重试下拉 |
| | 批量打包下载 | 顶部「打包下载 (N) ▾」点击展开下拉菜单，支持 **按语种分文件夹**（`zh-CN/...`）与 **按原图分文件夹**（`1_图1/...`）两种结构；`N`、菜单「已排除 X 张」、ZIP 实际条目统一按「成功且未被排除」计算并自动跳过置灰卡片（AI 质检未通过默认置灰、手动恢复后重新计入）；筛选按钮只影响查看，不影响 ZIP 内容 |

---

## 四、设计规范（Airy Mint Studio）

| 类别 | Token / 场景 | 规范值 | 说明 |
| :--- | :--- | :--- | :--- |
| **色彩体系** | 全局底色 | `#EDF6F4` + 薄荷 / 天光径向柔光 | 清冷、通透的薄荷绿 AI 工作台氛围，与参考站 `#F8FAFC` 的轻盈基调一致 |
| | 工作区画布 | `#F2FAF7` + 渐变光晕 + `20px` 点阵 | 中央空状态使用半透明磨砂白卡片、柔光漂浮光斑与渐变标题 |
| | 面板 / 卡片 | `#FFFFFF/95` + `1px solid #DCECE8` + `22px–24px` 圆角 | 左侧历史栏与右侧配置栏作为悬浮圆角卡片；卡片使用低对比薄荷阴影；异常态继续使用 `amber` / `rose` 语义色 |
| | 主行动点 | 渐变 `#1BC694 → #089F73 → #068563` | 高亮薄荷绿 CTA（开始翻译、选择本地图片、绑定 Key），带柔光与轻微悬浮反馈 |
| | 品牌强调色 | `#078463`（浅底 `#F0FBF6` / `#E9FAF2`，描边 `#A9E7D0` / `#29BE95`） | 翠绿色，用于选中态、步骤编号、开关、已开通状态与下载操作；辅助高亮 `emerald-400` |
| | 文字色阶 | 主文字 `#142B2B` · 次级 `#3F605C` · 辅助 `#657E7C` · 占位 `#8DA7A4` | 带青调的深墨绿文字，保证浅底可读性 |
| | 警告 / 异常 | `amber-50/500/800` / `rose-50/600` | 限流预警、空间预警与接口错误反馈 |
| **布局与对齐** | 导航与侧栏 | 顶栏 `64px` · 左栏 `236px/256px` · 右栏 `316px/336px` | 桌面端三栏以 `12px` 间距悬浮于柔光背景上，各自独立滚动，CTA 吸底 |
| | 卡片固定轨高 | 顶栏 `h-10`（40px）· 底栏 `h-11`（44px） | 保障同行不同状态卡片棋盘完全平齐 |
| | 表单与语言 | 4 列语言胶囊网格 · 圆角分段切换器 · 渐变开关 | 语言网格对齐参考站的四列语言选择布局；主按钮 `44px` 高、`14px` 圆角 |
| **字体与动效** | 字体族 | `Inter` / `Segoe UI` + 中文系统无衬线 + 等宽字体（`tabular-nums`） | 模型 ID、像素、耗时、文件名、字数统计统一等宽对齐 |
| | 入场与氛围动效 | `studioRise`（`0.48s` 首屏上浮）· `studioDrift`（`8s` 柔光缓慢漂移）· `studio-modal-enter`（`0.19s` 弹窗） | 动效仅用于层次与氛围，支持 `prefers-reduced-motion` |

---

## 五、验收标准

| 编号 | 验收维度 | 通过标准 |
| :--- | :--- | :--- |
| **A-01** | 火山方舟双模型配置 | 绑定 ARK API Key 后可同步图像重绘模型与视觉分析模型，按发布时间最新优先排序并自动选中默认主力模型；支持零成本一键检测与本地缓存；`Key 仅存于本地浏览器` 提示紧邻 API Key 标签 |
| **A-02** | VLM 锁词与核对缓存 | 全量走 VLM 提取 → 意译 → Seedream 重绘；默认开启「生成前 AI 自动确认」由 AI 自动确认直接出图，关闭时弹出译文审核窗（支持原图×语种二级筛选、编辑、切换保留与重译）；取消弹窗不建空历史，再次点生成直接命中翻译缓存 |
| **A-03** | 像素对齐与格式保真 | 后端按原图宽高计算合法 `"WIDTHxHEIGHT"`，前端默认同尺寸对齐并自动按原图格式导出（PNG 为无透明通道 24-bit RGB PNG，JPG/WebP 原样导出） |
| **A-04** | 置灰排除与 AI 质检 | 「生成后 AI 自动质检」默认开启（可手动关闭）；开启后不通过自动置灰并展示总结与明细；置灰后保留「对比」与「重新生成」入口，禁用单独「下载」并自动从打包下载中排除；卡片支持手动排除/恢复，AI 质检未通过卡片可显式恢复导出；恢复、再次排除及历史恢复后的状态持久保存至 IndexedDB（旧历史中未通过但未标记恢复的记录同样默认排除）；工具栏提供质检与导出状态筛选及实时数量 |
| **A-05** | 重绘/重试与异常兜底 | 卡片冻结原生成快照参数；「立即重新生成」原地重绘，「新建单图项目重新生成」不自动开始；429 不自动重试；失败信息支持滚动防溢出；多图完成历史计数与画布一致 |
| **A-06** | 无状态与工程卫生 | 服务端零磁盘文件写入（`/api/health` 返回 `stateless: true`）；IndexedDB 无 30 条上限且底部展示真实浏览器空间；`npx tsc --noEmit --noUnusedLocals --noUnusedParameters` 与 `npm run build` 均零错误 |
