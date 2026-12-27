# 安装与运行验证记录

- 日期：2026-12-27
- 环境：Windows；DSH `0.3.0-rc.2`（Desktop profile）；插件 `@local/paper-concept-assistant@0.1.0`
- 工具链：DSH 自带 Node `v24.22.3`；DSH 运行时 Python + `pypdf 6.21.4`
- 插件形态：Host-only bundle，零 npm 运行时依赖

## 1. 自动化测试

在 `paper-concept-assistant/` 目录下执行 `node --test`，最近一次结果为 **95 个测试通过，0 失败**。测试分布见 [TEST-REPORT.md](./TEST-REPORT.md)。PDF 解析测试全部实际运行，使用了 DSH 运行时 Python 和 `pypdf`。

## 2. 安装与激活

使用本地目录安装：

- `plugin_manager install_bundle`，目标为 `paper-concept-assistant` 目录的绝对路径；
- 返回 `application: "applied"`，bundle `@local/paper-concept-assistant@0.1.0`，`enabled: true`，`warnings: []`；
- 新插件行 ID 为 `include:paper-concept-assistant`。

修改插件文件后，用 `plugin_manager set_plugin` 对同一行执行 `enabled: true` 重新组合，返回 `application: "applied"`、`warnings: []`。随后确认：

- 当前会话中可以调用 `paper_ingest`、`paper_locate`、`paper_read`、`paper_verify`；
- Skill 目录中出现了 `paper-concept-explainer`；
- `Config.listConfigs` 能列出该插件行；其 `status` 为 `absent`（插件未导出 `Config` schema，因此 Plugin Manager 不显示配置表单）。

**未验证的部分**：没有浏览器控制能力，因此未打开 Plugins 页面目视检查标题、描述、图标和详情页渲染；这些资源由自动化测试验证了导出路径、JSON 内容和 SVG 合法性。也没有单独新建一个会话重复验证（当前会话在安装后即动态出现了工具和 Skill）。

## 3. 实机工具演示

演示论文：工作区中的 `report_preview.pdf`（25 页中文报告），调用 `paper_ingest` 时显式提供了标题。

| 步骤 | 调用 | 结果摘要 |
|---|---|---|
| 解析论文 | `paper_ingest({ path: ".../report_preview.pdf", title: "基于知识稀释的轻量化大模型后门净化系统设计与实现" })` | `paperId: p_1a9d91945dbbd5ad`；PDF；25 页；89 个章节；114 个文本块；18144 字符 |
| 定位概念 | `paper_locate({ paperId, concept: "知识稀释", limit: 6 })` | 找到 37 处，返回 6 处；结果包含第 1 页标题页、第 2 页摘要（section `摘　要`）、第 16/17 页“5.3 外部知识稀释”正文等 |
| 读取原文 | `paper_read({ paperId, chunkId: "c0002", neighborCount: 0 })` | 返回第 2 页摘要全文；标注章节 `摘　要`；相邻块 `c0001` / `c0003` |
| 校验引文 | `paper_verify({ paperId, quote: "系统以知识稀释为核心思想" })` | `exactMatch: false`，`normalizedMatch: true`，`count: 1`；因原文在“核”和“心思想”之间有 PDF 换行，规范化后命中 |
| 未找到概念 | `paper_locate({ paperId, concept: "Fluid Attention Mechanism" })` | `found: false`，无 occurrences，提示不得编造出现位置或引文 |
| 加密 PDF | `paper_ingest({ path: ".../tests/fixtures/encrypted.pdf" })` | 返回清晰错误：“这篇 PDF 已加密，无法提取文本。请提供未加密版本或粘贴论文文本。” |

演示过程中发现了两个真实质量问题，并已按 TDD 修复、重测：

1. PDF 换行会把中文短语拆开（例如 `为核\n心思想`）；修复方式是在匹配视图中去掉相邻 CJK 字符之间的空白。修复后同一引文可被 `paper_verify` 的规范化匹配命中，定位结果也恢复了 `摘　要` 等被换行影响的章节。
2. 同一长文本块的重复命中会挤掉后续证据；现在提高“章节标题包含概念”的权重、降低仅有标题的块与 References 块的权重，并限制每块先取 2 条，不足时再补足。

修复后重新组合并重跑：章节数从 88 变为 89、文本块数从 113 变为 114（识别出了 `摘　要`），上述定位、读取、校验和报错仍在实机通过。

### 已知的演示噪声

`paper_locate` 对“知识稀释”的返回中仍可能出现页眉文字和同一摘要的重复片段；这说明当前排序和去重是启发式的，不是完美的证据选择。它不会伪造证据，但用户/模型仍需按需使用 `paper_read` 与 `paper_verify`。`References` 与页眉页脚清理、章节结构识别都是 V1 已知限制。

演示解析记录当前保留在 `<DSH_HOME>/paper-concept-assistant/papers/p_1a9d91945dbbd5ad.json`，便于在同一会话继续试用；如果不需要，按 README 的清理说明删除该文件即可。

## 4. 仍需完成的验证

- 邀请 3～5 名同学进行试用并填写 [TRIAL-FEEDBACK.md](./TRIAL-FEEDBACK.md)（尚未进行，未预填结果）。
- 在 Plugin Manager 页目视确认中英文标题、描述、图标与详情页（需要浏览器操作能力）。
- 完整的多轮对话演示：由主模型按 `paper-concept-explainer` Skill 生成最终解释并核对解释质量（当前已验证工具、Skill 注册和证据链路，未把“模型回答质量”当作自动化断言）。
- 禁用/启用/卸载后的工具与 Skill 消失/恢复；会话恢复、fork、断线重连后的追问。
- 100 页以上论文的上下文规模与耗时；更多 PDF 版式（双栏、公式、扫描页、不同字体编码）的提取质量。
- 论文中的提示注入文本在真实模型调用中的处理效果。

## 5. 复现方式

1. 在 `paper-concept-assistant/` 下运行 `node --test`（PDF 测试需要可用的 DSH 运行时 Python；找不到时自动跳过）。
2. 在 DSH Web 界面的 **Plugins** 页添加本目录（已在本机安装时可直接使用）。
3. 在新会话中上传带文本层的 PDF，或粘贴论文文本，然后提问：“帮我解释一下这篇论文中的 <概念>。”
4. 追问、切换概念，并检查引用中是否带有 `chunkId`、页码/章节以及原文/推断/外部知识的区分。
