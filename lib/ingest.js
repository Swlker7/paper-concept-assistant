import { chunkPages, inferTitle, normalizeDocumentText } from './chunk.js'
import { resolveConfig } from './config.js'
import { PaperError } from './errors.js'
import { hashContent, makePaperId } from './ids.js'
import { extractPdf as defaultExtractPdf } from './pdf.js'

function hasPdfMagic(bytes) {
  if (!(bytes instanceof Uint8Array)) return false
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('latin1')
  return head.includes('%PDF-')
}

function sourceNameOf(displayPath) {
  if (typeof displayPath !== 'string' || displayPath.length === 0) return undefined
  const parts = displayPath.split(/[\\/]/u)
  return parts.at(-1) || undefined
}

function decodeTextBytes(bytes, maxTextChars) {
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch (error) {
    throw new PaperError('文件内容不是有效的 UTF-8 文本，V1 暂不支持该格式。', 'unsupported-file', { cause: error })
  }
  if (text.includes('\u0000')) {
    throw new PaperError('文件看起来是二进制内容，不是论文文本。V1 只支持 PDF 或 UTF-8 文本。', 'unsupported-file')
  }
  const controls = (text.match(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g) ?? []).length
  if (controls > 8) {
    throw new PaperError('文件看起来是二进制内容，不是论文文本。V1 只支持 PDF 或 UTF-8 文本。', 'unsupported-file')
  }
  const normalized = normalizeDocumentText(text)
  if (normalized.length === 0) {
    throw new PaperError('论文文本为空；请提供包含正文的论文内容。', 'empty-text')
  }
  if (normalized.length > maxTextChars) {
    throw new PaperError(`论文文本超过 ${maxTextChars} 字符上限；请缩小到需要解释的章节。`, 'text-too-large')
  }
  return normalized
}

function explicitTitleOf(args) {
  if (args.title === undefined) return undefined
  if (typeof args.title !== 'string') throw new PaperError('title 必须是字符串。', 'invalid-input')
  const value = args.title.trim()
  return value.length > 0 ? value : undefined
}

function resolveTitle({ explicitTitle, metadataTitle, text, warnings }) {
  if (explicitTitle !== undefined) return explicitTitle
  if (typeof metadataTitle === 'string' && metadataTitle.trim().length > 0) return metadataTitle.trim()
  const inferred = inferTitle(text)
  if (inferred !== null) {
    warnings.push('未提供论文标题，已从正文首行推断。')
    return inferred
  }
  return ''
}

function summaryOf(record, reused) {
  return {
    paperId: record.paperId,
    title: record.title,
    sourceKind: record.sourceKind,
    pageCount: Number.isInteger(record.pageCount) ? record.pageCount : 0,
    sectionCount: record.sections.length,
    chunkCount: record.chunks.length,
    charCount: record.charCount,
    reused,
    warnings: Array.isArray(record.warnings) ? [...record.warnings] : [],
    note: reused
      ? '这篇论文已解析过，已复用现有记录。后续调用请传这个 paperId。'
      : '论文已解析并保存。后续调用请传这个 paperId。',
  }
}

/**
 * Create the ingest service used by the paper_ingest tool.
 *
 * @param {{ store: import('./store.js').PaperStore, config?: object, extractPdf?: Function, now?: () => string }} services
 */
export function createIngestor({ store, config, extractPdf = defaultExtractPdf, now = () => new Date().toISOString() }) {
  const settings = resolveConfig(config)

  async function storeNewRecord(record) {
    const { created } = await store.put(record)
    return summaryOf(record, !created)
  }

  async function ingestPdfBytes({ bytes, displayPath, title, warnings = [], signal }) {
    const contentHash = hashContent(bytes)
    const paperId = makePaperId(contentHash)
    const existing = await store.get(paperId)
    if (existing !== undefined) return summaryOf(existing, true)

    const extracted = await extractPdf({
      bytes,
      pythonPath: settings.pythonPath,
      timeoutMs: settings.parseTimeoutMs,
      signal,
    })
    if (!extracted || !Array.isArray(extracted.pages)) {
      throw new PaperError('PDF 解析失败：解析结果缺少页面文本。', 'parse-failed')
    }
    const pages = extracted.pages.map((text, index) => ({
      pageNumber: index + 1,
      text: normalizeDocumentText(typeof text === 'string' ? text : ''),
    }))
    const visibleChars = pages.reduce((total, page) => total + page.text.replace(/\s/gu, '').length, 0)
    if (visibleChars < settings.minPdfTextChars) {
      throw new PaperError(
        '这篇 PDF 未检测到可提取的文本层，可能是扫描件。V1 不支持 OCR，请提供文本版。',
        'no-text-layer',
      )
    }

    const emptyPages = pages.filter(page => page.text.length === 0).length
    if (pages.length > 1 && emptyPages > 0 && emptyPages / pages.length >= 0.5) {
      warnings.push(`检测到 ${emptyPages} 页没有可提取文本，可能是扫描页。`)
    }
    const allWarnings = [
      ...(Array.isArray(extracted.warnings) ? extracted.warnings.filter(item => typeof item === 'string') : []),
      ...warnings,
    ]
    const resolvedTitle = resolveTitle({
      explicitTitle: title,
      metadataTitle: extracted.metadataTitle,
      text: pages.map(page => page.text).join('\n\n'),
      warnings: allWarnings,
    })
    const built = chunkPages(pages, {
      chunkTargetChars: settings.chunkTargetChars,
      chunkMaxChars: settings.chunkMaxChars,
    })
    if (built.chunks.length === 0) {
      throw new PaperError('这篇 PDF 未检测到可提取的文本层，无法建立论文上下文。', 'no-text-layer')
    }

    const record = {
      version: 1,
      paperId,
      title: resolvedTitle,
      sourceKind: 'pdf',
      ...(sourceNameOf(displayPath) === undefined ? {} : { sourceName: sourceNameOf(displayPath) }),
      contentHash,
      createdAt: now(),
      charCount: built.charCount,
      pageCount: pages.length,
      sections: built.sections,
      chunks: built.chunks,
      warnings: allWarnings,
    }
    return storeNewRecord(record)
  }

  async function ingestText({ text, displayPath, title, warnings = [] }) {
    const contentHash = hashContent(text)
    const paperId = makePaperId(contentHash)
    const existing = await store.get(paperId)
    if (existing !== undefined) return summaryOf(existing, true)

    const allWarnings = [...warnings]
    const resolvedTitle = resolveTitle({
      explicitTitle: title,
      metadataTitle: undefined,
      text,
      warnings: allWarnings,
    })
    const built = chunkPages([{ pageNumber: null, text }], {
      chunkTargetChars: settings.chunkTargetChars,
      chunkMaxChars: settings.chunkMaxChars,
    })
    const record = {
      version: 1,
      paperId,
      title: resolvedTitle,
      sourceKind: 'text',
      ...(sourceNameOf(displayPath) === undefined ? {} : { sourceName: sourceNameOf(displayPath) }),
      contentHash,
      createdAt: now(),
      charCount: built.charCount,
      pageCount: 0,
      sections: built.sections,
      chunks: built.chunks,
      warnings: allWarnings,
    }
    return storeNewRecord(record)
  }

  return {
    /**
     * @param {{ path?: string, text?: string, title?: string }} args
     * @param {{ pathReader?: (request: { path: string, maxBytes: number, signal?: AbortSignal }) => Promise<{ bytes: Uint8Array, displayPath?: string }>, signal?: AbortSignal }} [runtime]
     */
    async ingest(args, runtime = {}) {
      if (args === null || typeof args !== 'object' || Array.isArray(args)) {
        throw new PaperError('paper_ingest 参数必须是对象。', 'invalid-input')
      }
      const hasPath = args.path !== undefined
      const hasText = args.text !== undefined
      if (hasPath === hasText) {
        throw new PaperError('path 和 text 必须且只能提供一个。', 'invalid-input')
      }
      const title = explicitTitleOf(args)
      const { signal } = runtime

      if (hasText) {
        if (typeof args.text !== 'string') {
          throw new PaperError('论文文本必须是字符串。', 'invalid-input')
        }
        const normalized = decodeTextBytes(Buffer.from(args.text, 'utf8'), settings.maxTextChars)
        return await ingestText({ text: normalized, title })
      }

      if (typeof args.path !== 'string' || args.path.trim().length === 0) {
        throw new PaperError('论文文件路径不能为空。', 'invalid-input')
      }
      if (typeof runtime.pathReader !== 'function') {
        throw new PaperError('当前环境无法读取论文文件。请直接粘贴论文文本。', 'fs-unavailable')
      }
      const filePath = args.path.trim()
      const looksPdf = /\.pdf$/iu.test(filePath)
      const maxBytes = looksPdf ? settings.maxPdfBytes : settings.maxTextChars * 4 + 4
      const read = await runtime.pathReader({ path: filePath, maxBytes, signal })
      if (!read || !(read.bytes instanceof Uint8Array)) {
        throw new PaperError('读取论文文件失败：没有得到文件内容。', 'read-failed')
      }

      if (hasPdfMagic(read.bytes)) {
        return await ingestPdfBytes({
          bytes: read.bytes,
          displayPath: read.displayPath ?? filePath,
          title,
          signal,
        })
      }

      const warnings = []
      if (looksPdf) warnings.push('文件扩展名为 .pdf 但内容不是 PDF，已按文本处理。')
      const normalized = decodeTextBytes(read.bytes, settings.maxTextChars)
      return await ingestText({
        text: normalized,
        displayPath: read.displayPath ?? filePath,
        title,
        warnings,
      })
    },
  }
}
