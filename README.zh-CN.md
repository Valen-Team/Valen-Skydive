<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/wordmark-dark.svg">
    <img src="docs/media/wordmark.svg" width="288" alt="Open Skydive">
  </picture>
</p>

<h3 align="center">开源 AI 桌面助手 · 语音或文字指挥 macOS、Windows 与 Linux</h3>

<p align="center">
  说句话或打几个字，蓝色虚拟指针带你预览落点，跨应用把事做完；关键一步由你确认，按 <kbd>Esc</kbd> 随时接管。
</p>

<p align="center">
  <a href="https://github.com/Valen-Team/open-skydive/releases/tag/v0.6.6"><img src="https://img.shields.io/badge/%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC-v0.6.6-3964FE?style=flat" alt="v0.6.6"></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20%E8%8A%AF%E7%89%87%20%C2%B7%20Apple%20%E5%85%AC%E8%AF%81-34C759?logo=apple&amp;logoColor=white" alt="macOS Apple 芯片已公证">
  <img src="https://img.shields.io/badge/Windows-x64-0078D4" alt="Windows x64">
  <img src="https://img.shields.io/badge/Linux-X11%20%7C%20Wayland-E95420?logo=linux&amp;logoColor=white" alt="Linux X11 | Wayland">
  <a href="https://github.com/Valen-Team/open-skydive/actions/workflows/ci.yml"><img src="https://github.com/Valen-Team/open-skydive/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-555555" alt="Apache 2.0"></a>
</p>

<p align="center">
  <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/Open-Skydive-0.6.6-mac-arm64.dmg"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD-macOS%20DMG-0A84FF?style=for-the-badge&amp;logo=apple&amp;logoColor=white" height="44" alt="下载 macOS DMG"></a>
  <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/Open-Skydive-0.6.6-windows-x64.exe"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD-Windows%20EXE-0078D4?style=for-the-badge" height="44" alt="下载 Windows EXE"></a>
  <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/open-skydive_0.6.6_amd64.deb"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD-Linux%20DEB-E95420?style=for-the-badge&amp;logo=linux&amp;logoColor=white" height="44" alt="下载 Linux DEB"></a>
  <a href="https://valen-team.github.io/open-skydive/demo/?lang=zh"><img src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E4%BD%93%E9%AA%8C-%E5%85%8D%E5%AE%89%E8%A3%85-1E232C?style=for-the-badge" height="44" alt="在线免安装体验"></a>
  <br>
  <sub>另提供：<a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/Open-Skydive-0.6.6-mac-arm64.pkg">macOS PKG</a> · <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/open-skydive-linux-x64.tar.gz">Linux 便携包</a> · <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/SHA256SUMS.txt">SHA-256 校验和</a></sub>
</p>

<p align="center">
  <a href="README.md"><strong>English</strong></a>　·　<b>简体中文</b>　·　<a href="#capsule-skywing">悬浮胶囊与 Skywing</a>　·　<a href="#download">安装</a>　·　<a href="#privacy">模型与隐私</a>　·　<a href="#faq">常见问题</a>　·　<a href="https://valen-team.github.io/zh-Hans/open-skydive/">完整文档</a>
</p>

- **下载即用，自带离线语音。** macOS、Windows 和 Linux 都有开箱即用的安装包，内置中英文离线语音识别，不用配环境、不用开终端，打开就能直接开口试用。
- **干活过程看得见，随时能打断、能改口。** 收窄成轻巧的悬浮胶囊停在桌边，每一步动作和确认都在眼前；做到一半想改主意，直接开口或按 **Esc** 就能停下重来。
- **软件不会用？让它“只教我”。** 打开只读引导模式，它只在屏幕上圈出下一步该点哪里，不碰你的鼠标和键盘，由你自己动手。
- **桌边常驻 Skywing 桌面伙伴。** 原创小伙伴会跟着任务切换状态，鼠标靠近自动让开，不想被打扰时一键开启点击穿透或随时关闭。
- **本机直编办公文档，绝不改坏原件。** 在设置里按需装好文档扩展，就能直接处理 Excel、CSV、Word、PPT 和 PDF，先看修改预览，确认后另存新副本；也能顺手把邮件里的会议整理成日历草稿。
- **隐私克制，模型随你挑。** 敏感软件一键排除、自动遮挡画面，全程零遥测；支持直接连 ChatGPT、主流云端模型或本机 Ollama / LM Studio，也可以把桌面能力接入 Claude Code、Codex 和 Cursor。

---

## 它能帮你干哪些真活

| 想干什么 | 直接说或输入 |
| --- | --- |
| **跨应用比价填表** | 对比左边的 8 套工具包报价，选含运费 2800 元内且 2 个工作日内到货最便宜的一家，填进右侧采购单并存为草稿。 |
| **只教我，不代点** | 告诉我这个图表怎么导出成 SVG，只在屏幕上标出下一步，不要替我点击。 |
| **本机处理办公文档** | 在 `budget.xlsx` 里标出超预算的行并新增汇总表，先给我看修改预览，再另存为新副本。 |
| **提取日历日程** | 读取这封邮件里的会议时间和时区，帮我生成一条日历草稿。 |
| **中途改口与叫停** | 等等，标题照旧，改选晚场，填好后先别发送。 |

**[v0.6.6](docs/releases/v0.6.6.md) 新增：** 悬浮胶囊与 Skywing 桌面伙伴、应用级隐私遮挡、本机文档与日历工具、巴西葡萄牙语界面、私有 IPC MCP 自动发现、语音包断点续传，以及空闲自动更新提示（支持 Ubuntu DEB 授权升级）。

<a id="product-demo"></a>

<p align="center">
  <a href="docs/media/quote-to-draft-zh.mp4?raw=true"><img src="docs/media/quote-to-draft-zh.gif" alt="Open Skydive 从左边的报价表中选出供应商，切换到右边的窗口填写采购单，等用户确认后保存草稿。"></a>
  <br>
  <sub>真实桌面实录：对比左侧四家报价、填写右侧决策记录，并在你确认后保存草稿 PO-142（<a href="docs/media/quote-to-draft-zh.mp4?raw=true">观看 64 秒中文字幕 MP4</a> · macOS 源码版 <a href="https://github.com/Valen-Team/open-skydive/tree/96e2dae8996cb273b390736597a993f429371a70"><code>96e2dae</code></a> 录制）。</sub>
</p>

<details>
<summary>报价计算明细、示例文件与复现步骤</summary>

团队需在 2 个工作日内以含运费 400 美元以内采购 8 套工具包。**Cedar**（45 × 8 + 27 = **387 美元**，2 个工作日）是唯一同时满足交期与预算的供应商（Oak 需 3 天；Juniper 434 美元；Pine 424 美元）。

并排打开 [quotes.html](tools/fixtures/quotes.html) 与 [decision.html](tools/fixtures/decision.html)（同目录保留 [decision.js](tools/fixtures/decision.js)），用**框选工作区**仅框住这两个窗口，选择**单脑** + **每次询问**，输入：

> Compare quotes for 8 kits. Pick the cheapest within $400 shipped and 2 business days. Fill Decision Log. Include delivery in the reason (max 45 chars). Save draft.

</details>

---

<a id="capsule-skywing"></a>

## 悬浮胶囊与 Skywing 桌面伙伴

把完整面板收窄为一条轻巧的悬浮胶囊，实时显示听写转写、步骤进度、内联审批卡与一键**停止**；搭配可选原创桌面伙伴 **Skywing**，随任务实时切换状态，鼠标靠近自动避让，也支持点击穿透。

<p align="center">
  <img src="docs/media/v066-capsule-skywing-light-zh.png" width="49%" alt="浅色模式：悬浮胶囊展示待确认审批卡与取消/确认执行按钮，右下角为等待确认状态的 Skywing 桌面伙伴">
  <img src="docs/media/v066-capsule-skywing-dark-zh.png" width="49%" alt="深色模式：悬浮胶囊展示待确认审批卡与取消/确认执行按钮，右下角为等待确认状态的 Skywing 桌面伙伴">
</p>

<p align="center">
  <img src="docs/media/v066-capsule-states-zh.png" width="100%" alt="悬浮胶囊四种实拍状态：听写中实时语音转写、执行中步骤状态、待确认审批卡、已完成简洁回复气泡">
</p>

<p align="center">
  <img src="docs/media/v066-skywing-states-zh.png" width="100%" alt="Skywing 桌面伙伴七种实时状态：待机、聆听中、思考中、操作中、等待确认、已完成、休眠">
</p>

| 组件 | 核心特性 |
| --- | --- |
| **悬浮胶囊** | 紧凑 / 标准 / 大号尺寸、浅色 / 深色主题、回复气泡、步骤历史抽屉与一键隐藏到托盘（立即停止收音、截屏、实时语音与 MCP 桥接）。 |
| **Skywing 桌面伙伴** | 原创 7 态视觉反馈、指针自动避让、静态图模式、点击穿透及自定义本地皮肤导入。 |

---

## 核心优势

**1. 内置离线流式语音 + 本机瞬时指令**
内置 `134 MB` 中英流式识别模型（可选按需下载 `838 MB` Qwen3-ASR 0.6B 或 `198 MB` Whisper Base 多语言包）。滚动、1–48 离线控件编号、指向并说话、快捷算术、直达网址和本地 OCR 标签点击全部在本机零延迟完成。

**2. 单脑 / 双脑独立复核**
**单脑**由一个视觉模型直接规划，轻量省额度；开启**双脑**后，**Valen-Decision 4B** 在无标记截图上独立复核语音意图、点击坐标、风险等级和执行结果，双脑不一致时自动拦截。

**3. 蓝色虚拟指针、三档审批与硬安全底线**
点击前先由蓝色虚拟指针预览落点。提供**每次询问**、**智能审批**（仅自动放行已核验低风险步骤）与仅本次生效的 **Turbo** 三档；付款、删除、发布、授权、终端命令、敏感输入框与多行文本在三档下均强制人工确认。

**4. 应用级隐私遮挡与非破坏式本机文档工具**
被设为**排除**的应用自动在截图中遮挡，并阻断辅助功能、OCR 与 MCP 读取。本机 Excel / CSV / Word / PPT / PDF 工具运行在独立用户 Python 环境中，自动剥离 API 密钥、只读打开源文件、拦截带宏写入（`.xlsm` / `.pptm` / VBA），经预览确认后另存新副本。

**5. 零监听端口的私有 IPC MCP 桥**
本机 MCP 自动发现默认走用户私有的 Unix 域套接字（macOS / Linux）或命名管道（Windows），带会话过期机制且不开任何 TCP 监听端口；外部编程助手仅能看到已共享区域，执行仍受桌面审批约束。

---

<a id="download"></a>

## 下载与安装

三平台桌面安装包均已内置 Electron、原生键鼠驱动与 `134 MB` 中英文离线语音包。

| 平台 | 下载 v0.6.6 | 说明 |
| --- | --- | --- |
| **macOS · Apple 芯片** | [DMG](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/Open-Skydive-0.6.6-mac-arm64.dmg) · [PKG](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/Open-Skydive-0.6.6-mac-arm64.pkg) | 已完成 Developer ID 签名与 Apple 公证。控制桌面需开启[录屏与辅助功能权限](docs/packaging.md#macos-first-launch)。 |
| **Windows · x64** | [EXE](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/Open-Skydive-0.6.6-windows-x64.exe) | 安装到当前用户（无需管理员权限）。SignPath 证书审核中暂未签名，核对 [SHA-256](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/SHA256SUMS.txt) 后若 SmartScreen 提示请点**「更多信息 → 仍要运行」**；目标窗口需为普通权限。 |
| **Linux · x64** | [DEB](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/open-skydive_0.6.6_amd64.deb) · [便携包 `.tar.gz`](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/open-skydive-linux-x64.tar.gz) | 完整桌面控制推荐 **X11**（`libX11`、`libXtst`）。[Wayland](docs/getting-started.zh-CN.md#linux) 通过 XDG 门户默认仅标注（验证全局急停快捷键后可开启指针控制）。 |
| **浏览器（免安装）** | [在线打开](https://valen-team.github.io/open-skydive/demo/?lang=zh) · [离线 HTML](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/open-skydive.html) | 免权限、免密钥体验「夜航现场」改海报与选座练习画布。 |

[SHA-256 校验和](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.6/SHA256SUMS.txt) · [全部版本与历史下载](https://github.com/Valen-Team/open-skydive/releases) · [签名与安装排障](docs/packaging.md)

**从 v0.6.5 升级：** macOS 和 Ubuntu DEB 请手动安装上方 v0.6.6 安装包；Windows 在 v0.6.5 中选**「设置 → 检查更新 → 查看新版本」**下载运行。自 v0.6.6 起，空闲时自动检查更新，支持一键**更新并重启**、推迟 24 小时（**稍后**）或**跳过本版**。[升级详情](docs/packaging.md#one-line-install-homebrew-and-updates)

<details>
<summary>通过终端一行命令或 Homebrew 安装</summary>

终端安装脚本会自动获取最新发行版并在安装前校验 SHA-256。

```sh
# macOS（Apple 芯片）或 Linux（x64）
curl -fsSL https://raw.githubusercontent.com/Valen-Team/open-skydive/main/scripts/install.sh | sh

# macOS Homebrew 安装
brew tap valen-team/skydive https://github.com/Valen-Team/open-skydive
brew install --cask valen-team/skydive/open-skydive
```

```powershell
# Windows（64 位 PowerShell）
irm https://raw.githubusercontent.com/Valen-Team/open-skydive/main/scripts/install.ps1 | iex
```

</details>

<a id="workflow"></a>
<a id="first-run"></a>
<a id="local"></a>

### 三步快速上手

1. **免密钥试用。** 打开应用点**一键体验**或**无需账号，试用真实桌面**（也可直接打开[中文在线画布](https://valen-team.github.io/open-skydive/demo/?lang=zh)）。想试本机指令，可下载[徒步手册](docs/field-guide-zh.html?raw=true)，在**本地指令**模式下框选网页并输入 `查找，然后输入“日落山脊”`。
2. **连接视觉模型。** 点**连接真实桌面**，按需选择 ChatGPT / Codex、API 密钥、本机 Ollama / LM Studio 或自定义接口。初次建议选**单脑** + **每次询问**（或先开**只标注，不操作**）。
3. **只共享需要的区域。** 用**框选工作区**框住目标窗口，确认前看清蓝色指针落点，随时按 **Esc** 中断。

---

<a id="connections"></a>
<a id="privacy"></a>

## 模型与隐私

| 连接方式 / 模式 | 配置方式 | 会发往外部的数据 |
| --- | --- | --- |
| **离线画布、本地指令与离线语音** | 开箱内置（免账号、免密钥） | **无。** 语音转写、控件编号、指向并说话与本地 OCR 均留在本机。 |
| **本机视觉模型（Ollama / LM Studio）** | 一键扫描 `127.0.0.1`（选**单脑**） | 关闭云端功能后，**数据不出本机**。 |
| **ChatGPT / Codex 账号** | 官方 Codex CLI 登录（隔离私有目录） | 选区截图与任务上下文走你的 ChatGPT / Codex 额度（只读会话）。 |
| **OpenAI · DeepSeek · Gemini · Claude · OpenRouter · NVIDIA NIM · 自定义接口** | API 密钥（可选系统加密保存） | 仅将选区截图、指令与近期操作发给你选的那一家。 |
| **双脑复核（Valen 4B）** | 执行模式中可选开启 | 无标记截图与转写发往托管 `Valen 4B`（或自建 `VALEN_API_URL`）。 |
| **实时语音（Gemini Live · OpenAI Realtime · 千问实时会话）** | 默认关闭（**设置 → 实时语音**） | 麦克风音频发往所选云端实时引擎；共享屏幕需单独授权。 |

<a id="qwen-live"></a>

- **确认输入前先看光标在哪。** 框选限制截图和指针目标，键盘输入发往当前聚焦窗口。
- **详细配置：** [模型连接说明](docs/getting-started.zh-CN.md#model-setup) · [千问实时会话配置](docs/getting-started.zh-CN.md#qwen-live) · [数据流向与平台能力矩阵](docs/getting-started.zh-CN.md#source-capabilities) · [完整隐私策略](https://valen-team.github.io/zh-Hans/open-skydive/start/models-and-privacy/#privacy-policy) · [环境变量说明](.env.example)

---

## 日常控制速查

| 你想 | 这样做 |
| --- | --- |
| **语音或打字下指令** | 点胶囊/控制栏，或按住全局说话快捷键（macOS/X11 默认 `Cmd/Ctrl+Shift+Space`，Windows 默认 `Ctrl+Alt+Space`）。 |
| **中断 / 退出控制** | 按一次 <kbd>Esc</kbd>（或点**停止**）中断当前步骤；1 秒内连按两次 <kbd>Esc</kbd> 退出桌面控制。 |
| **中途改口 / 追问** | 暂停后直接说改动要求，或问“刚才点了哪里”，核对新画面后再继续。 |
| **只教我，不代点** | 开启**只标注，不操作**或获取单步提示，仅高亮落点、不触发键鼠。 |
| **控件编号与九宫格** | 按 <kbd>Cmd/Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>（或说 `显示编号`）标出 1–48 号控件，或说 `显示九宫格`。 |
| **常用斜杠指令** | `/budget`、`/undo`、`/watch`、`/window`、`/handoff`、`/mcp`、`/prefs`。 |
| **切换界面语言** | 在顶部栏直接切换**简体中文**、**English**、**Español** 与 **Português (Brasil)**。 |

---

<a id="faq"></a>

## 常见问题

**免费开源**
Open Skydive 基于 Apache 2.0 协议免费开源。离线画布、本地指令、内置离线语音和本机 Ollama / LM Studio 模型均零费用；接入云端模型时使用你自己的 API Key 或 ChatGPT / Codex 额度。

**无需预先安装 Node.js、Python 或 Codex CLI**
桌面安装包已内置运行环境与离线语音；可选本机文档工具和官方 Codex 登录组件均可在设置中按需安装。

**国内下载可选语音包慢怎么办？**
默认的 `134 MB` 中英语音包已内置，断网可用。可选语音包（`Qwen3-ASR 0.6B` / `Whisper Base`）支持断点续传、设置内离线导入 `.tar.bz2`，或启动前设置 `SKYDIVE_GITHUB_MIRRORS=auto` 自动测速择优。

---

## 开发者入口

<a id="build"></a>

### 从源码运行

需要图形桌面、**Node.js 22.12+** 和 npm。

```sh
git clone https://github.com/Valen-Team/open-skydive.git
cd open-skydive
npm ci
npx install-electron
npm start
```

```sh
# 环境自检（不截屏、不打印密钥）
node tools/doctor.mjs --json

# 可选本机文档工具运行环境（桌面安装包请在设置中安装）
npm run document-runtime:check
npm run document-runtime:install
```

<a id="mcp"></a>

### MCP 与编程助手

支持接入 **Claude Code**、**Codex**、**Cursor** 与 **OpenCode**。v0.6.5+ 安装包内置 `--skydive-mcp` 与 `/mcp` 注册；源码仓库自带 `desktop/mcp.mjs`：

```sh
node desktop/mcp.mjs --status
node desktop/mcp.mjs --print-config claude   # 或 codex | cursor | opencode
```

在**设置 → 语音与操作选项**开启**允许本机 MCP 自动发现**即可启用私有套接字 / 命名管道桥接（设置 `SKYDIVE_MCP_BRIDGE_ONLY=1` 可将抓屏严格限制在应用已共享区域）。详见[客户端配置指南](skills/open-skydive/SKILL.md)与 [MCP 权限说明](docs/mcp.md)。

- [完整文档](https://valen-team.github.io/zh-Hans/open-skydive/) · [测试指南](docs/testing.md) · [性能实测](docs/performance.md) · [从源码打包](docs/packaging.md#build-from-source)
- [Hugging Face Space](https://huggingface.co/spaces/Valen-Team/Open-Skydive?lang=zh) · [Valen-Decision](https://github.com/Valen-Team/Valen) · [Roller](https://github.com/Valen-Team/Roller)

---

## 社区与贡献

**你最想交给它哪件事？** 欢迎[反馈问题或提出功能建议](https://github.com/Valen-Team/open-skydive/issues/new/choose)。请使用示例数据，并移除截图和诊断报告中的隐私信息。

[贡献指南](CONTRIBUTING.md#简体中文) · [Pull Request](https://github.com/Valen-Team/open-skydive/pulls) · [行为准则](CODE_OF_CONDUCT.md#简体中文) · [私下报告安全漏洞](SECURITY.md#私下报告安全漏洞)

欢迎加入 [Valen Team Discord](https://discord.gg/TcVX8ks7bw)，或扫描下方二维码加入 **Open Skydive 交流群（二群）**。

<p align="center">
  <a href="docs/media/wechat-group.png"><img src="docs/media/wechat-group-compact.svg" width="172" height="172" alt="用微信扫码加入 Open Skydive 交流群（二群）"></a>
  <br><sub>请在 2027 年 1 月 3 日前扫码。若已过期，欢迎在 <a href="https://github.com/Valen-Team/open-skydive/issues">Issues</a> 留言提醒我们更新。</sub>
</p>

Open Skydive 是 [Valen Team](https://github.com/Valen-Team) 独立开发的 [OpenAI Skydive](https://openai.com/index/meet-skydive/) 开源替代方案，与 OpenAI 无隶属关系。[技术观察与局限](docs/observations.md) · [Apache 2.0 许可证](LICENSE)

<a id="贡献者"></a>
<a href="https://github.com/Valen-Team/open-skydive/graphs/contributors">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Valen-Team/open-skydive/contributor-cards/contributors-zh-dark.svg">
    <img src="https://raw.githubusercontent.com/Valen-Team/open-skydive/contributor-cards/contributors-zh-light.svg" width="1080" alt="Open Skydive 贡献者">
  </picture>
</a>

<details>
<summary>贡献者主页</summary>

[查看实时更新的完整名单](https://github.com/Valen-Team/open-skydive/tree/contributor-cards)

<!-- profiles:start -->

[@Liuziyu77](https://github.com/Liuziyu77) · [@SYuan03](https://github.com/SYuan03) · [@yuhangzang](https://github.com/yuhangzang) · [@qiaowoo](https://github.com/qiaowoo) · [@caseclose](https://github.com/caseclose) · [@FreeCodeBaby](https://github.com/FreeCodeBaby) · [@nickhuuu](https://github.com/nickhuuu) · [@wenkangwei](https://github.com/wenkangwei) · [@yumestk](https://github.com/yumestk) · [@brixtonpham](https://github.com/brixtonpham) · [@Yihao-Xu-777](https://github.com/Yihao-Xu-777) · [@o0stinger0o](https://github.com/o0stinger0o) · [@cbbtoagi](https://github.com/cbbtoagi) · [@Aaryanxvi](https://github.com/Aaryanxvi) · [@hailong-oki](https://github.com/hailong-oki) · [@jigs1188](https://github.com/jigs1188) · [@ARG-NILLS](https://github.com/ARG-NILLS) · [@bartoopl](https://github.com/bartoopl) · [@xjackzenvey](https://github.com/xjackzenvey) · [@AmeyaP25](https://github.com/AmeyaP25) · [@lliooly](https://github.com/lliooly) · [@CHiSwsz](https://github.com/CHiSwsz) · [@raysun0501](https://github.com/raysun0501) · [@jusbenny0](https://github.com/jusbenny0) · [@abddba1313-art](https://github.com/abddba1313-art) · [@fazal-bhinder](https://github.com/fazal-bhinder) · [@jay23606](https://github.com/jay23606) · [@AbhijitK20](https://github.com/AbhijitK20) · [@Abdullah-5603](https://github.com/Abdullah-5603) · [@Torch4084](https://github.com/Torch4084) · [@layneyu](https://github.com/layneyu) · [@Gamedirection](https://github.com/Gamedirection) · [@SVolsa](https://github.com/SVolsa) · [@nabeelbaghoor](https://github.com/nabeelbaghoor) · [@JayChauhan2](https://github.com/JayChauhan2) · [@pabbl](https://github.com/pabbl)

<!-- profiles:end -->

</details>
