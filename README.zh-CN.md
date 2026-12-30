<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/wordmark-dark.svg">
    <img src="docs/media/wordmark.svg" width="288" alt="Open Skydive">
  </picture>
</p>

<h3 align="center">随时可接管的开源桌面 AI 助手 · macOS、Windows 与 Linux</h3>

<p align="center">
  动口或打字跨应用协作——蓝色虚拟指针先瞄准再点击，关键操作由你把关，轻按 <kbd>Esc</kbd> 即可瞬间拿回控制权。
</p>

<p align="center">
  <a href="https://github.com/Valen-Team/open-skydive/releases/tag/v0.6.7"><img src="https://img.shields.io/badge/%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC-v0.6.7-3964FE?style=flat" alt="v0.6.7"></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20%E8%8A%AF%E7%89%87%20%C2%B7%20Apple%20%E5%85%AC%E8%AF%81-34C759?logo=apple&amp;logoColor=white" alt="macOS Apple 芯片已公证">
  <img src="https://img.shields.io/badge/Windows-x64-0078D4" alt="Windows x64">
  <img src="https://img.shields.io/badge/Linux-X11%20%7C%20Wayland-E95420?logo=linux&amp;logoColor=white" alt="Linux X11 | Wayland">
  <a href="https://github.com/Valen-Team/open-skydive/actions/workflows/ci.yml"><img src="https://github.com/Valen-Team/open-skydive/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-555555" alt="Apache 2.0"></a>
</p>

<p align="center">
  <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/Open-Skydive-0.6.7-mac-arm64.dmg"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD-macOS%20DMG-0A84FF?style=for-the-badge&amp;logo=apple&amp;logoColor=white" height="44" alt="下载 macOS DMG"></a>
  <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/Open-Skydive-0.6.7-windows-x64.exe"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD-Windows%20EXE-0078D4?style=for-the-badge" height="44" alt="下载 Windows EXE"></a>
  <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/open-skydive_0.6.7_amd64.deb"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD-Linux%20DEB-E95420?style=for-the-badge&amp;logo=linux&amp;logoColor=white" height="44" alt="下载 Linux DEB"></a>
  <a href="https://valen-team.github.io/open-skydive/demo/?lang=zh"><img src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E4%BD%93%E9%AA%8C-%E5%85%8D%E5%AE%89%E8%A3%85-1E232C?style=for-the-badge" height="44" alt="在线免安装体验"></a>
  <br>
  <sub>另提供：<a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/Open-Skydive-0.6.7-mac-arm64.pkg">macOS PKG</a> · <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/open-skydive-linux-x64.tar.gz">Linux 便携包</a> · <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/SHA256SUMS.txt">SHA-256 校验和</a></sub>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong> ·
  <a href="#capsule-skywing">悬浮胶囊与 Skywing</a> ·
  <a href="#download">安装上手</a> ·
  <a href="#privacy">模型与隐私</a> ·
  <a href="#mcp">MCP 桥接</a> ·
  <a href="https://valen-team.github.io/zh-Hans/open-skydive/">完整文档</a> ·
  <a href="https://github.com/Valen-Team">by Valen Team ↗</a>
</p>

<a id="product-demo"></a>

<p align="center">
  <img src="docs/media/hero-zh.gif" alt="Open Skydive：悬浮胶囊离线听写、蓝色虚拟指针预瞄保存草稿、人工确认卡片与 Skywing 桌面伙伴实时联动。" width="100%">
  <br>
  <sub>离线语音听写、蓝色指针预瞄、人工审批确认与 Skywing 实时陪伴 · <a href="docs/media/quote-to-draft-zh.mp4?raw=true">观看 64 秒真实桌面实录（中文字幕 MP4）→</a></sub>
</p>

<details>
<summary>展开查看实录动图、报价明细与复现步骤</summary>

<p align="center">
  <a href="docs/media/quote-to-draft-zh.mp4?raw=true"><img src="docs/media/quote-to-draft-zh.gif" alt="Open Skydive 对比左侧四家报价、填写右侧决策记录，并在用户确认后保存草稿。"></a>
  <br>
  <sub>macOS 源码版 <a href="https://github.com/Valen-Team/open-skydive/tree/96e2dae8996cb273b390736597a993f429371a70"><code>96e2dae</code></a> 真实录制。</sub>
</p>

团队需在 2 个工作日内以含运费 400 美元以内采购 8 套工具包。**Cedar**（45 × 8 + 27 = **387 美元**，2 个工作日）是唯一同时满足交期与预算的供应商（Oak 需 3 天；Juniper 434 美元；Pine 424 美元）。

并排打开 [quotes.html](tools/fixtures/quotes.html) 与 [decision.html](tools/fixtures/decision.html)（同目录保留 [decision.js](tools/fixtures/decision.js)），用**框选工作区**仅框住这两个窗口，选择**单脑** + **每次询问**，输入：

> Compare quotes for 8 kits. Pick the cheapest within $400 shipped and 2 business days. Fill Decision Log. Include delivery in the reason (max 45 chars). Save draft.

请确保同一列的单位一致。例如，`$45 USD` 和 `$40 CAD` 虽然都用美元符号，但币种不同，OCR 比价会拒绝对这两行排序。

</details>

> **[v0.6.7](docs/releases/v0.6.7.md) 更新**：新增暂停任务按需恢复与示例值本地工作流演练，并改进桌面操作结果核验、离线听写、表格处理与日历时间解析。

---

## 为什么选择 Open Skydive？

- **下载即说，零环境门槛。** 三平台原生安装包内置 `134 MB` Apache-2.0 中英离线流式语音识别（并可选按需下载 Qwen3-ASR 0.6B / Whisper Base）。滚动、1–48 控件编号、指向并说话、快捷算术、直达网址与本地 OCR 全部零云端延迟运行——不用终端、无需 API Key 即可直接试用。
- **看得见、拦得住，底线清晰。** 点击前先由蓝色虚拟指针预瞄落点。遇到陌生软件可切换**只标注，不操作（只教我）**，只高亮不代点；协作模式提供**每次询问**、**智能审批**与仅本次生效的 **Turbo** 三档，付款、删除、发布、授权、终端命令、敏感输入框与多行文本在任意档位均强制人工确认，按 <kbd>Esc</kbd> 秒级中断。
- **可选 Valen-Decision 4B 双脑复核。** 日常可用**单脑**轻量执行；开启**双脑**后，**Valen-Decision 4B** 在无标记截图上独立校验语音意图、点击坐标、风险等级与画面结果，双脑意见不一致即自动拦截点击。
- **默认隐私，办公文档绝不改坏原件。** 全程零遥测；设为**排除**的敏感应用在截图中自动黑屏，并阻断辅助功能、OCR 与 MCP 读取。可选本机 Excel / CSV / Word / PPT / PDF 工具运行在独立 Python 环境中，自动剥离 API 密钥、只读打开源文件、拦截带宏写入（`.xlsm` / `.pptm` / VBA），经预览确认后另存新副本。

### 它能帮你干哪些真活

| 场景 | 直接说或输入 |
| --- | --- |
| **跨应用比价填表** | 对比左边的 8 套工具包报价，选含运费 2800 元内且 2 个工作日内到货最便宜的一家，填进右侧采购单并存为草稿。 |
| **只教我，不代点** | 告诉我这个图表怎么导出成 SVG，只在屏幕上标出下一步，不要替我点击。 |
| **本机处理办公文档** | 在 `budget.xlsx` 里标出超预算的行并新增汇总表，先给我看修改预览，再另存为新副本。 |
| **提取日历草稿** | 读取这封邮件里的会议时间和时区，帮我生成一条日历草稿。 |
| **中途改口与叫停** | 等等，标题照旧，改选晚场，填好后先别发送。 |

---

<a id="capsule-skywing"></a>

## 悬浮胶囊与 Skywing 桌面伙伴

把完整面板收窄为一条轻巧的悬浮胶囊，实时展示语音转写、步骤进度、内联审批卡与一键**停止**；搭配可选原创桌面伙伴 **Skywing**，随任务实时切换 7 种状态，鼠标靠近自动避让，不想被打扰时可开启点击穿透或深色模式。

<p align="center">
  <img src="docs/media/capsule-skywing-zh.gif" width="100%" alt="悬浮胶囊四种实时状态、浅/深色主题与 Skywing 桌面伙伴七种实时状态联动动画">
</p>

| 组件 | 核心体验 |
| --- | --- |
| **悬浮胶囊** | 紧凑 / 标准 / 大号尺寸、浅色 / 深色主题、回复气泡、步骤历史抽屉与一键隐藏到托盘（立即停止收音、截屏、实时语音与 MCP 桥接）。 |
| **Skywing 桌面伙伴** | 原创 7 态视觉反馈、指针自动避让、静态图模式、点击穿透及自定义本地皮肤导入。 |

---

<a id="download"></a>

## 下载与三步上手

三平台桌面安装包均已内置 Electron、原生键鼠驱动与 `134 MB` 中英文离线语音包。

| 平台 | 下载 v0.6.7 | 说明 |
| --- | --- | --- |
| **macOS · Apple 芯片** | [DMG](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/Open-Skydive-0.6.7-mac-arm64.dmg) · [PKG](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/Open-Skydive-0.6.7-mac-arm64.pkg) | Developer ID 签名与 Apple 公证。控制桌面需开启[录屏与辅助功能权限](docs/packaging.md#macos-first-launch)。 |
| **Windows · x64** | [EXE](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/Open-Skydive-0.6.7-windows-x64.exe) | 安装到当前用户（无需管理员权限）。SignPath 证书审核中暂未签名，请核对 [SHA-256](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/SHA256SUMS.txt)；目标窗口需为普通权限。 |
| **Linux · x64** | [DEB](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/open-skydive_0.6.7_amd64.deb) · [便携包 `.tar.gz`](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/open-skydive-linux-x64.tar.gz) | 完整桌面控制推荐 **X11**（`libX11`、`libXtst`）。[Wayland](docs/getting-started.zh-CN.md#linux) 通过 XDG 门户默认仅标注。 |
| **浏览器（免安装）** | [在线打开](https://valen-team.github.io/open-skydive/demo/?lang=zh) · [离线 HTML](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.7/open-skydive.html) | 免权限、免密钥体验「夜航现场」练习画布。 |

**从 v0.6.6 升级** · 在 **设置 → 检查更新** 按提示操作，或退出应用后用上方对应安装包覆盖安装，保留原有用户数据目录（[全部版本](https://github.com/Valen-Team/open-skydive/releases) · [签名与排障](docs/packaging.md)）。

<details>
<summary>通过终端一行命令或 Homebrew 安装</summary>

```sh
# macOS（Apple 芯片）或 Linux（x64）——安装前自动校验 SHA-256
curl -fsSL https://raw.githubusercontent.com/Valen-Team/open-skydive/main/scripts/install.sh | sh

# macOS Homebrew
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

1. **免密钥先试手感。** 打开应用点**一键体验**或**无需账号，试用真实桌面**（也可直接体验[中文在线画布](https://valen-team.github.io/open-skydive/demo/?lang=zh)）。想试本地指令，可打开[徒步手册](docs/field-guide-zh.html?raw=true)，在**本地指令**模式下框选窗口并输入 `查找，然后输入“日落山脊”`。
2. **接入你的模型。** 点**连接真实桌面**，按需选择 ChatGPT / Codex、API 密钥、本机 Ollama / LM Studio 或自定义接口。初次建议选**单脑** + **每次询问**（或先开**只标注，不操作**）。
3. **只共享需要的区域。** 用**框选工作区**框住目标窗口，确认前核对蓝色指针落点，随时按 <kbd>Esc</kbd> 中断（1 秒内连按两次退出桌面控制）。

---

<a id="connections"></a>
<a id="privacy"></a>
<a id="qwen-live"></a>

## 模型、隐私与常用控制

| 连接方式 / 模式 | 配置方式 | 会发往外部的数据 |
| --- | --- | --- |
| **离线画布、本地指令与离线语音** | 开箱内置（免账号、免密钥） | **无。** 语音转写、控件编号、指向并说话与本地 OCR 均留在本机。 |
| **本机视觉模型（Ollama / LM Studio）** | 一键扫描 `127.0.0.1`（选**单脑**） | 关闭云端功能后，**数据不出本机**。 |
| **ChatGPT / Codex 账号** | 官方 Codex CLI 登录（隔离私有目录） | 选区截图与任务上下文走你的 ChatGPT / Codex 额度（只读会话）。 |
| **OpenAI · DeepSeek · Gemini · Claude · OpenRouter · NVIDIA NIM · 自定义接口** | API 密钥（可选系统加密保存） | 仅将选区截图、指令与近期操作发给你选的那一家。 |
| **双脑复核（Valen 4B）** | 执行模式中可选开启 | 无标记截图与转写发往托管 `Valen 4B`（或自建 `VALEN_API_URL`）。 |
| **实时语音（Gemini Live · OpenAI Realtime · 千问实时会话）** | 默认关闭（**设置 → 实时语音**） | 麦克风音频发往所选云端实时引擎；共享屏幕需单独授权。 |

框选限制截图与指针范围，确认键盘输入前请留意当前聚焦窗口。配置参考：[模型连接说明](docs/getting-started.zh-CN.md#model-setup) · [千问实时会话](docs/getting-started.zh-CN.md#qwen-live) · [数据流向矩阵](docs/getting-started.zh-CN.md#source-capabilities) · [隐私策略](https://valen-team.github.io/zh-Hans/open-skydive/start/models-and-privacy/#privacy-policy) · [`.env.example`](.env.example)

<details>
<summary>展开查看：日常快捷键、斜杠指令与常见问题</summary>

| 你想 | 这样做 |
| --- | --- |
| **语音或打字下指令** | 点胶囊/控制栏，或按住全局说话快捷键（macOS/X11 默认 `Cmd/Ctrl+Shift+Space`，Windows 默认 `Ctrl+Alt+Space`）。 |
| **中断 / 退出控制** | 按一次 <kbd>Esc</kbd>（或点**停止**）中断当前步骤；1 秒内连按两次 <kbd>Esc</kbd> 退出桌面控制。 |
| **中途改口 / 追问** | 暂停后直接说改动要求，或问“刚才点了哪里”，核对新画面后再继续。 |
| **控件编号与九宫格** | 按 <kbd>Cmd/Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>（或说 `显示编号`）标出 1–48 号控件，或说 `显示九宫格`。 |
| **常用斜杠指令** | `/budget`、`/undo`、`/watch`、`/window`、`/handoff`、`/mcp`、`/prefs`。 |
| **切换界面语言** | 顶部栏直接切换**简体中文**、**English**、**Español** 与 **Português (Brasil)**。 |

<a id="faq"></a>

- **是否免费开源？** 基于 Apache 2.0 协议免费开源。离线画布、本地指令、内置离线语音与本机 Ollama / LM Studio 均零费用；云端模型使用你自己的 API Key 或 ChatGPT / Codex 额度。
- **需要先装 Node.js、Python 或 Codex CLI 吗？** 不需要。桌面安装包已内置运行环境与离线语音；可选本机文档工具与官方 Codex 登录组件均在设置中按需安装。
- **可选语音包从 GitHub 下载较慢？** 默认 `134 MB` 中英语音包已内置，断网可用；可选语音包支持断点续传、设置内离线导入 `.tar.bz2`，或启动前设置 `SKYDIVE_GITHUB_MIRRORS=auto`。

</details>

---

## 开发者入口

<a id="mcp"></a>

### 零监听端口的私有本地 MCP 桥

将桌面能力安全接入 **Claude Code**、**Codex**、**Cursor** 与 **OpenCode**。本机自动发现默认走用户私有的 Unix 域套接字（macOS / Linux）或命名管道（Windows），**不开启任何 TCP 监听端口**；外部编程助手仅能看到你共享的区域，所有操作仍受桌面审批门控。

```sh
node desktop/mcp.mjs --status
node desktop/mcp.mjs --print-config claude   # 或 codex | cursor | opencode
```

在**设置 → 语音与操作选项**开启**允许本机 MCP 自动发现**（设置 `SKYDIVE_MCP_BRIDGE_ONLY=1` 可将抓屏严格限定在已共享区域）。v0.6.5+ 安装包内置 `--skydive-mcp` 与 `/mcp` 注册。详见[客户端配置指南](skills/open-skydive/SKILL.md)与 [MCP 权限说明](docs/mcp.md)。

<a id="build"></a>

<details>
<summary>从源码运行（需要 Node.js 22.12+ 与 npm）</summary>

```sh
git clone https://github.com/Valen-Team/open-skydive.git
cd open-skydive
npm ci
npx install-electron
npm start

# 环境自检（不截屏、不打印密钥）
node tools/doctor.mjs --json
```

[完整文档](https://valen-team.github.io/zh-Hans/open-skydive/) · [测试指南](docs/testing.md) · [性能实测](docs/performance.md) · [从源码打包](docs/packaging.md#build-from-source) · [Hugging Face Space](https://huggingface.co/spaces/Valen-Team/Open-Skydive?lang=zh)

</details>

---

<a id="more-from-valen-team"></a>

## 来自 Valen Team 开源生态

[Valen Team · 万澜](https://github.com/Valen-Team) 致力于构建面向快速决策与自进化智能体的开源技术栈，覆盖**决策模型**、**轨迹与评测基建**以及**桌面级 AI 助手**。

<div align="center">
<table>
  <tr>
    <td width="50%" valign="top" align="center">
      <a href="https://github.com/Valen-Team/Valen/blob/main/README_zh.md"><img src="https://raw.githubusercontent.com/Valen-Team/.github/main/profile/assets/project-valen.svg" width="280" alt="Valen-Decision"></a><br>
      <strong><a href="https://github.com/Valen-Team/Valen/blob/main/README_zh.md">Valen-Decision →</a></strong><br>
      探索 Open Skydive 双脑模式背后独立复核语音意图与点击坐标的开源决策模型。
    </td>
    <td width="50%" valign="top" align="center">
      <a href="https://github.com/Valen-Team/Roller/blob/main/README_zh-CN.md"><img src="https://raw.githubusercontent.com/Valen-Team/.github/main/profile/assets/project-roller.svg" width="280" alt="Roller"></a><br>
      <strong><a href="https://github.com/Valen-Team/Roller/blob/main/README_zh-CN.md">Roller →</a></strong><br>
      日常在用 Claude Code 或 Codex？一条命令导入本机历史会话，可视化回放工具调用并导出 SFT 训练数据。
    </td>
  </tr>
</table>
</div>

<p align="center">
  <a href="https://github.com/Valen-Team"><img src="https://img.shields.io/badge/Follow-%40Valen--Team-0A84FF?style=for-the-badge&amp;logo=github&amp;logoColor=white" alt="在 GitHub 关注 @Valen-Team"></a>
  <br>
  <sub>在 GitHub 关注 <strong>Valen Team</strong>，第一时间获取新开源决策模型、Agent 评测基建与桌面助手发布动态。</sub>
</p>

---

## 社区与贡献

**你最想交给它哪件事？** 欢迎[反馈问题或提出功能建议](https://github.com/Valen-Team/open-skydive/issues/new/choose)（请使用示例数据，并遮挡截图与诊断报告中的隐私信息）。

[贡献指南](CONTRIBUTING.md#简体中文) · [Pull Request](https://github.com/Valen-Team/open-skydive/pulls) · [行为准则](CODE_OF_CONDUCT.md#简体中文) · [私下报告安全漏洞](SECURITY.md#私下报告安全漏洞) · [Discord](https://discord.gg/TcVX8ks7bw) · [微信交流群](https://valen-team.github.io/zh-Hans/community/)

所有项目的最新微信交流群二维码统一在[官网社区页](https://valen-team.github.io/zh-Hans/community/)维护，点击即可扫码入群。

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
