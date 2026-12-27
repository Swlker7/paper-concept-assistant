# 测试报告

- 日期：2026-12-27
- 基线：DSH `0.3.0-rc.2`（Desktop profile），插件版本 `0.1.0`
- 环境：DSH 自带 Node `v24.22.3`；DSH 运行时 Python + `pypdf 6.21.4`；无 npm 运行时依赖

## 1. 自动化测试

在本目录运行 `node --test`。最近一次结果：**95 个测试，95 通过，0 失败**。

| 测试文件 | 关注点 | 测试数 |
|---|---|---:|
| `tests/normalize.test.js` | NFKC、大小写、连字符/软连字符、CJK 换行、偏移映射 | 10 |
| `tests/locate.test.js` | 精确/大小写/规范化/变体匹配、词边界、排序、定义候选、片段边界 | 17 |
| `tests/chunk.test.js` | 文本清理、标题识别（中英文、编号、References）、分块不跨页、章节范围 | 11 |
| `tests/store.test.js` | 内容哈希/`paperId`、JSON 持久化、去重、损坏记录、ID 校验 | 6 |
| `tests/verify.test.js` | 引文精确/规范化校验、跨行 CJK、计数、定位、参数边界 | 7 |
| `tests/read.test.js` | 按块读取、相邻块、字符预算、截断、页码/章节 | 6 |
| `tests/dsh-fs.test.js` | 通过 `ctx.fs` 读取、cwd、缺失/目录/过大/错误映射 | 5 |
| `tests/pdf.test.js` | 真实 PDF 文本/元数据、空白板、加密、损坏、超时、Python 查找 | 8 |
| `tests/ingest.test.js` | 文本/PDF 入库、标题推断、去重、扫描件、错误传播、大小上限 | 8 |
| `tests/config.test.js` | 配置默认值、校验、存储目录解析 | 2 |
| `tests/skill.test.js` | Skill frontmatter 解析与随包 Skill 文档校验 | 4 |
| `tests/plugin.test.js` | 工具/Skill 注册、工具端到端、路径读取、真实 PDF、持久化、无 Skill 降级 | 6 |
| `tests/package.test.js` | bundle 清单、locale、图标、patch、README、相对导入与依赖约束 | 5 |
| **合计** |  | **95** |

PDF 相关测试会查找 DSH 运行时 Python；如果环境中没有可用的 Python/pypdf，这些用例会明确显示为 skipped，而不是冒充通过。

## 2. SPEC 验收用例（TC-01～TC-10）

| 用例 | 自动化/实机依据 | 当前状态 |
|---|---|---|
| TC-01 输入正常 PDF | `pdf.test.js`、`ingest.test.js`、`plugin.test.js`；实机解析 25 页中文 PDF | 通过（解析与入库） |
| TC-02 输入纯文本 | `ingest.test.js`、`plugin.test.js` 的文本工具链测试 | 通过（集成级自动化） |
| TC-03 查询标准概念 | 定位/定义候选/排序测试；Skill 中的类型与输出规则；**未对最终模型解释做自动断言** | 工具与协议通过；解释质量待试用 |
| TC-04 查询跨领域概念 | Skill 要求原领域含义、本文用法、含义变化；定位和上下文工具通过 | 解释质量待试用 |
| TC-05 查询作者自定义概念 | 定义候选与 `paper_read` 证据链路；Skill 要求优先引用原始定义 | 工具与协议通过；解释质量待试用 |
| TC-06 查询不存在的概念 | `locate.test.js` 的 not-found 用例；实机调用 `Fluid Attention Mechanism` 返回未找到 | 通过（工具层；模型遵循情况由 Skill 约束） |
| TC-07 论文定义不充分 | Skill 的 `Uncertain` 规则；无自动语义判定 | 待试用/人工 |
| TC-08 继续追问 | DSH 会话保留对话；`paperId` 持久化与工具重查测试通过；**未做完整实机多轮质量评估** | 机制通过；对话质量待试用 |
| TC-09 切换新概念 | 工具按显式 `paperId` 查新概念，论文记录不变；Skill 要求保留论文 | 机制通过；对话质量待试用 |
| TC-10 PDF 无法解析 | `pdf.test.js` 的加密/损坏用例；`ingest.test.js` 的空白/扫描件用例；实机加密 PDF 报错 | 通过（解析与提示） |

## 3. SPEC 修订中的 IT-01～IT-15（实机验证状态）

| 编号 | 状态 |
|---|---|
| IT-01 干净 profile 安装 + 新会话 | 部分：安装、激活、工具/Skill 可见已在当前 profile 验证；未单独新建会话重复 |
| IT-02 上传 PDF 并解释 | 部分：实机 PDF 解析、定位、读取、校验通过；未评测最终解释质量 |
| IT-03 纯文本/路径 | 自动化通过；DSH 内文本路径未单独实机重复 |
| IT-04 标准概念 | 工具与 Skill 规则通过；最终回答质量待试用 |
| IT-05 跨领域概念 | 待试用 |
| IT-06 作者自定义概念 | 待试用 |
| IT-07 未找到概念 | 实机通过；模型不编造由 Skill 约束 |
| IT-08 定义不充分 | 待试用 |
| IT-09 追问/比较 | 自动化工具链通过；完整实机对话待试用 |
| IT-10 切换概念 | 机制通过；完整实机对话待试用 |
| IT-11 加密/扫描/损坏/空文本 | 通过（自动化 + 实机加密 PDF） |
| IT-12 100+ 页论文 | 部分：25 页实机，长文本分块与性能上限由自动化覆盖；未测 100+ 页真实 PDF |
| IT-13 论文内提示注入 | Skill 明确视为不可信数据；未在真实模型调用中验证 |
| IT-14 会话恢复/fork/重启 | 部分：存储重载与插件重新组合后数据可读；会话 fork/恢复未实机 |
| IT-15 禁用/启用插件 | 未验证 |

## 4. 测试结论与待办

- **已通过**：论文解析、文本/PDF 入库、内容哈希去重、概念定位、定义候选启发式、原文读取、引文校验、错误分类、配置校验、Skill 解析与注册、工具注册、输出 schema 子集与输出值校验、bundle 元数据与依赖约束。
- **未通过/待完成项（不是隐瞒的“通过”）**：3～5 名同学的用户试用、完整对话级解释质量评估、Plugin Manager 视觉检查、会话 fork/恢复、禁用/重新启用/卸载、真实模型面对论文提示注入的表现、100+ 页真实 PDF 性能。
- 完整实机安装和演示输出见 [VERIFICATION.md](./VERIFICATION.md)；试用记录模板见 [TRIAL-FEEDBACK.md](./TRIAL-FEEDBACK.md)。
