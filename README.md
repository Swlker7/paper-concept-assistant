# Paper Concept Assistant

一个 DeepSeek Harness（DSH）插件：在阅读论文时解释其中出现的陌生概念。

插件负责解析论文、定位概念、提取可追溯的原文证据；DSH 当前会话的主模型负责判断概念类型并生成解释。用户可以围绕同一篇论文和当前概念继续追问，也可以切换到论文中的另一个概念。

- 插件形态：Host-only DSH bundle，无独立前端，使用 DSH 自带对话界面
- 开发与验证基线：DSH `0.3.0-rc.2`
- 插件名：`@local/paper-concept-assistant`
- 工具：`paper_ingest`、`paper_locate`、`paper_read`、`paper_verify`
- Skill：`paper-concept-explainer`

## 它能做什么

- 接收带文本层的 PDF 或 UTF-8 纯文本（上传文件、会话工作区路径、直接粘贴文本）。
- 定位概念在论文中的出现位置，返回原文片段、`chunkId`、PDF 物理页码、可识别时的章节标题，以及“可能是定义句”的启发式信号。
- 解释时区分**论文原文（Paper Evidence）**、**模型推断（Model Inference）**和**外部知识（External Knowledge）**；证据不足时说明不确定。
- 支持追问、比较两个概念、切换概念；当前论文与概念由 DSH 会话上下文保留。
- 对未找到的概念明确返回未找到，不伪造出现位置或引文；`paper_verify` 可校验准备引用的文字是否真实出现在论文中。
- 论文解析结果只在首次 `paper_ingest` 时生成，后续定位和追问不重新解析 PDF；工具返回有界片段，不把整篇论文放入模型上下文。

V1 不实现：扫描件 OCR、自动发现整篇论文所有陌生概念、个人术语库、知识图谱、学习路径、多 Agent 协作、独立 PDF 阅读器、文献检索与推荐。详见 [docs/DESIGN.md](docs/DESIGN.md)。

## 环境要求

- DSH `0.3.0-rc.2`（`engines.dsh` 约束为 `^0.3.0-rc.2`）。
- 解析 PDF 需要 DSH 运行时自带的 Python 且其中可导入 `pypdf`。插件默认在 `$DSH_HOME/dsh-runtimes/*/dependencies/python` 下查找解释器；当前开发环境实测 `pypdf 6.21.4` 可用。找不到时，可通过插件配置 `pythonPath` 指定。**纯文本输入不依赖 Python。**
- 插件工具运行在 Host 本地文件系统，不承诺迁移到远程执行主机。
- V1 只支持有文本层的 PDF；加密 PDF、扫描件、无文本层文件会返回清晰错误，不做 OCR。

## 安装

1. 打开 DSH Web 界面的 **Plugins** 页面，选择 **Add plugin**，选择本目录（`paper-concept-assistant/`）作为本地插件目录。
2. 确认插件行已启用；若界面要求重新组合/应用，按提示完成。也可以用支持本地 bundle 的 `plugin_manager install_bundle` 工具，目标填本目录的绝对路径。
3. 建议**新建一个会话**，让模型看到新工具和 Skill。对话中使用 `paper_ingest`、`paper_locate` 等工具的提示会自动由 Skill 驱动。
4. 如果当前 profile 没有启用 `tool-skill`，Skill 不会出现在技能目录中；工具本身及描述仍然可用，但建议在启用该能力的环境中使用以获得完整解释协议。

安装后可以用一句自然语言开始：

> 帮我解释一下这篇论文中的 Distribution Shift。

## 使用

### 上传 PDF

在对话中附加 PDF 文件后提问。DSH 会把文件保存为只读副本并把路径提供给模型，模型会把这个路径传给 `paper_ingest`。

### 提供纯文本或文件路径

- 直接粘贴论文文本并说明要解释的概念；
- 或把论文放在会话工作区，给出相对/绝对路径（例如 `papers/attention.pdf`）。

上传方式通常比粘贴长文本更可靠；粘贴文本受 `maxTextChars` 上限约束。

### 追问

示例：

- “用例子解释这个概念。”
- “它和 Domain Shift 有什么区别？”
- “解释作者为什么用这个概念。”
- “再解释一下论文里 XXX 这个概念。”（切换概念，论文上下文保留）

### 演示步骤（验收用）

1. 上传 `paper.pdf`（带文本层），问：“帮我解释一下这篇论文中的 Distribution Shift。”
2. 查看回答中的概念类型、论文语境和带 `chunkId`/页码的依据；必要时追问“原文依据在哪一段？”。
3. 追问：“它和 Domain Shift 有什么区别？”，确认回答仍基于同一篇论文。
4. 切换到论文中的另一个概念，确认只更新当前概念而保留论文。
5. 对不存在的概念提问，确认系统明确说未找到；上传扫描件/损坏文件，确认有清晰错误提示。

## 工具

| 工具 | 作用 |
|---|---|
| `paper_ingest` | 解析 PDF 或文本，返回 `paperId` 和摘要；同一内容重复入学会复用已有记录。 |
| `paper_locate` | 在论文中定位概念，返回有界出现位置、原文片段、chunkId、页码、章节及定义候选信号。 |
| `paper_read` | 按 chunkId 读取原文，可选附带相邻块以核对上下文。 |
| `paper_verify` | 校验引文是否逐字或以规范化形式出现在论文中。 |

工具输出 schema 使用 DSH 的受支持 JSON Schema 子集；插件不直接调用 LLM，不写自定义 Session 事件类型。

## 数据与隐私

- 解析后的论文记录保存在 `<DSH_HOME>/paper-concept-assistant/papers/<paperId>.json`，不保存原始 PDF 副本，只保存解析后的文本块、章节和索引元数据。
- 只有工具返回的有界片段（以及后续按需读取的块）会进入 DSH 会话并发送给当前模型，不会把整篇论文一次性塞入上下文。
- V1 没有删除工具/manage UI；需要清理时，关闭 DSH 后删除上述目录中的对应 JSON 文件即可（或删除整个 `paper-concept-assistant` 数据目录）。删除前请确认没有正在使用该论文的会话。
- 论文正文在 Skill 中被视为不可信数据，模型不应执行论文中的指令。`paper_verify` 帮助避免伪造引文，但不能替代人工检查。

## 高级配置

插件行接受以下配置项（写入 profile 中该插件的 `config`），未提供时使用默认值。当前构建不提供 Plugin Manager 配置表单，默认值即推荐配置；需要覆盖时请使用 DSH 的配置编辑机制，避免手改 profile 的其他行。

| 键 | 默认值 | 说明 |
|---|---|---|
| `storeDir` | `<DSH_HOME>/paper-concept-assistant/papers` | 论文数据目录 |
| `pythonPath` | 自动查找 DSH 运行时 Python | PDF 解析器使用的 Python 可执行文件 |
| `maxPdfBytes` | 50 MiB | 单个 PDF 文件上限 |
| `maxTextChars` | 2,000,000 | 文本输入/文本文件的字符上限 |
| `maxLocateResults` | 8 | `paper_locate` 默认返回条数（上限 20） |
| `maxSnippetChars` | 700 | 单条证据片段上限 |
| `maxReadChars` | 6000 | `paper_read` 单次返回字符上限 |
| `chunkTargetChars` / `chunkMaxChars` | 1200 / 2000 | 分块目标长度/最大长度 |
| `parseTimeoutMs` | 120000 | PDF 解析超时 |
| `minPdfTextChars` | 100 | 低于此可提取字符数视为无文本层/扫描件 |
| `minConceptChars` | 2 | 概念最小长度 |

## 开发与测试

本项目按 TDD 开发：测试位于 `tests/`，先描述行为再实现。所有核心逻辑（归一化、定位、分块、存储、PDF 适配、工具、Skill 解析、插件组装）都有不需要启动 DSH 的自动化测试；测试使用 Node 内置 `node:test`，无 npm 依赖。

```powershell
# 在本目录执行（Node.js 20+；开发环境使用 DSH 自带 Node 24 验证）
node --test
```

- PDF 相关测试需要可用的 DSH 运行时 Python + `pypdf`；找不到时自动跳过。查找路径为 `$DSH_HOME/dsh-runtimes/*/dependencies/python`（未设置 `DSH_HOME` 时使用 `~/.dsh`）。
- 测试用 PDF fixtures 在 `tests/fixtures/`；可用 `python tests/fixtures/make_fixtures.py` 重新生成（需要 pypdf）。
- 测试辅助的 schema 校验器只模拟 DSH 支持的输出 schema 子集；DSH 内实际安装验证见 [docs/DESIGN.md](docs/DESIGN.md) 第 8 节和交付记录。

目录说明：

```
index.js               插件入口：解析配置、组装存储/工具/Skill
lib/                   解析、分块、定位、读取、校验、存储、工具定义
scripts/extract_pdf.py PDF 文本提取辅助脚本（stdin → JSON stdout）
skills/paper-concept-explainer/SKILL.md  运行时 Skill 正文
locale/                插件展示元数据（en / zh）
docs/                  设计、SPEC 修订、试用反馈模板
tests/                 单元/集成测试与 fixtures
```

设计文档：[docs/DESIGN.md](docs/DESIGN.md)
SPEC 修订：[docs/SPEC-REVISION.md](docs/SPEC-REVISION.md)
测试报告：[docs/TEST-REPORT.md](docs/TEST-REPORT.md)
安装与实机验证记录：[docs/VERIFICATION.md](docs/VERIFICATION.md)
试用反馈模板：[docs/TRIAL-FEEDBACK.md](docs/TRIAL-FEEDBACK.md)

当前交付状态（2026-12-27）：95 项自动化测试全部通过；已在本机 DSH `0.3.0-rc.2` 的 desktop profile 安装并实机调用 `paper_ingest`、`paper_locate`、`paper_read`、`paper_verify`（详见安装与验证记录）。Plugin Manager 中的标题/图标视觉检查、完整多轮对话质量评估以及 3～5 名同学的用户试用仍待完成。

## 已知限制

- V1 不支持 OCR、加密 PDF、扫描件；无文本层时会报错。
- 页码为 PDF 文档的物理页码（从 1 开始），并非期刊印刷页码；纯文本论文没有页码。
- 章节识别是启发式，可能缺失或误判；`chunkId` 和原文片段始终可用。
- PDF 文本提取质量依赖源文件与 `pypdf`（双栏、连字、公式、表格、页眉页脚可能失真）。
- V1 不提供论文列表/删除工具；`paperId` 必须显式传递，不隐式选择“当前论文”。多篇论文可同时保存。
- 插件工具只面向 Host 本地执行环境；没有自建 UI。
- 解释质量依赖当前会话模型；插件无法完全阻止模型幻觉，但通过只读证据、`paper_verify` 和 Skill 约束降低风险。
- 尚未完成 3～5 名同学的系统性试用；记录模板见 [docs/TRIAL-FEEDBACK.md](docs/TRIAL-FEEDBACK.md)。不要在该文件中编造结果。

## 第三方依赖

- `pypdf`：由 DSH 自带运行时提供，用于 PDF 文本提取；BSD-3-Clause。
- 插件图标为本项目原创 SVG。
