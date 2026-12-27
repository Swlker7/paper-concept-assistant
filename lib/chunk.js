import { DEFAULTS } from './config.js'
import { PaperError } from './errors.js'
import { normalizeTerm } from './normalize.js'

const KNOWN_HEADINGS = new Set([
  'abstract', 'summary', 'introduction', 'background', 'related work', 'related works',
  'literature review', 'preliminaries', 'preliminary', 'method', 'methods', 'methodology',
  'approach', 'approaches', 'proposed method', 'proposed approach', 'framework',
  'experiments', 'experiment', 'experimental setup', 'evaluation', 'results', 'result',
  'analysis', 'discussion', 'conclusions', 'conclusion', 'limitations', 'acknowledgments',
  'acknowledgements', 'references', 'bibliography', 'appendix', 'appendices',
  'supplementary material', 'supplementary materials',
  '摘要', '引言', '绪论', '背景', '相关工作', '文献综述', '预备知识', '方法', '方法论',
  '实验', '实验设置', '评估', '结果', '分析', '讨论', '结论', '局限性', '致谢',
  '参考文献', '附录',
])
const REFERENCE_HEADINGS = new Set(['references', 'bibliography', '参考文献'])
const SENTENCE_END = /[.!?。！？;；,，]$/u
const TOC_DOTS = /\.{3,}|…{2,}|·{3,}/u
const NUMBERED_HEADING = /^(\d{1,2}(?:\.\d{1,2})*)\.?\s+(.+)$/u
const CHINESE_CHAPTER = /^第[一二三四五六七八九十百零〇\d]+章\s*(.+)$/u
const CHINESE_NUMBERED = /^([一二三四五六七八九十]+)[、.．]\s*(.+)$/u

/**
 * Remove BOM/NUL characters, normalize line endings, and trim outer whitespace.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeDocumentText(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/\uFEFF/g, '')
    .trim()
}

function headingKey(text) {
  return normalizeTerm(text).replace(/^[\s:：.。]+|[\s:：.。]+$/gu, '')
}

function headingTitleIsPlausible(title) {
  if (typeof title !== 'string') return false
  const trimmed = title.trim()
  if (trimmed.length < 2 || trimmed.length > 90) return false
  if (!/\p{L}/u.test(trimmed)) return false
  if (SENTENCE_END.test(trimmed)) return false
  if (/\d{4,}/u.test(trimmed)) return false
  if (trimmed.split(/\s+/u).filter(Boolean).length > 12) return false
  return true
}

function makeHeading(line, titleText, level) {
  const key = headingKey(titleText)
  if (!KNOWN_HEADINGS.has(key) && level === 1 && !NUMBERED_HEADING.test(line) && !CHINESE_CHAPTER.test(line) && !CHINESE_NUMBERED.test(line)) {
    return null
  }
  return {
    title: line,
    level,
    confidence: KNOWN_HEADINGS.has(key) ? 'high' : 'medium',
    isReferences: REFERENCE_HEADINGS.has(key),
  }
}

/**
 * Detect whether a single line (already trimmed) is a plausible section heading.
 * This is heuristic: unnumbered unknown titles are not treated as headings.
 *
 * @param {string} line
 * @returns {{ title: string, level: number, confidence: 'high' | 'medium', isReferences: boolean } | null}
 */
export function detectHeading(line) {
  if (typeof line !== 'string') return null
  const trimmed = line.trim()
  if (!trimmed || TOC_DOTS.test(trimmed)) return null

  const numbered = NUMBERED_HEADING.exec(trimmed)
  if (numbered !== null) {
    const titleText = numbered[2].trim()
    if (!headingTitleIsPlausible(titleText)) return null
    const level = numbered[1].split('.').length
    return makeHeading(trimmed, titleText, level)
  }

  const chapter = CHINESE_CHAPTER.exec(trimmed)
  if (chapter !== null) {
    const titleText = chapter[1].trim()
    if (!headingTitleIsPlausible(titleText)) return null
    return makeHeading(trimmed, titleText, 1)
  }

  const chineseNumbered = CHINESE_NUMBERED.exec(trimmed)
  if (chineseNumbered !== null) {
    const titleText = chineseNumbered[2].trim()
    if (!headingTitleIsPlausible(titleText)) return null
    return makeHeading(trimmed, titleText, 1)
  }

  if (!headingTitleIsPlausible(trimmed)) return null
  const key = headingKey(trimmed)
  if (!KNOWN_HEADINGS.has(key)) return null
  return makeHeading(trimmed, trimmed, 1)
}

/**
 * Infer a title from the first plausible line of the document.
 * Returns null when the first line is a heading or does not look like a title.
 *
 * @param {string} text
 * @returns {string | null}
 */
export function inferTitle(text) {
  const normalized = normalizeDocumentText(text)
  for (const rawLine of normalized.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    if (detectHeading(line) !== null) return null
    if (line.length > 200) return null
    if (/^[\d\s.,;:()\-]+$/u.test(line)) return null
    if (/^(?:https?:\/\/|www\.|doi\s*:|arxiv\s*:)/iu.test(line)) return null
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(line)) return null
    return line
  }
  return null
}

function sentenceUnits(text) {
  const units = []
  let start = 0
  for (let i = 0; i < text.length; i += 1) {
    if (!'.!?。！？'.includes(text[i])) continue
    let end = i + 1
    while (end < text.length && `"'”’)]}`.includes(text[end])) end += 1
    while (end < text.length && /\s/u.test(text[end])) end += 1
    units.push(text.slice(start, end))
    start = end
    i = end - 1
  }
  if (start < text.length) units.push(text.slice(start))
  return units
}

function splitLongBlock(text, maxChars) {
  if (text.length <= maxChars) return [text]
  const pieces = []
  let current = ''
  for (const unit of sentenceUnits(text)) {
    if (unit.length > maxChars) {
      if (current.trim()) pieces.push(current.trim())
      current = ''
      for (let offset = 0; offset < unit.length; offset += maxChars) {
        const part = unit.slice(offset, offset + maxChars).trim()
        if (part) pieces.push(part)
      }
      continue
    }
    if (current.length + unit.length > maxChars) {
      if (current.trim()) pieces.push(current.trim())
      current = unit
    } else {
      current += unit
    }
  }
  if (current.trim()) pieces.push(current.trim())
  return pieces
}

function pageBlocks(text, pageNumber) {
  const blocks = []
  let paragraph = []
  const flushParagraph = () => {
    const value = paragraph.join('\n').trim()
    paragraph = []
    if (value) blocks.push({ type: 'body', text: value, pageNumber })
  }
  const lines = normalizeDocumentText(text).split('\n')
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      flushParagraph()
      continue
    }
    const heading = detectHeading(trimmed)
    if (heading !== null) {
      flushParagraph()
      blocks.push({ type: 'heading', text: trimmed, heading, pageNumber })
      continue
    }
    paragraph.push(line.replace(/[ \t]+$/u, ''))
  }
  flushParagraph()
  return blocks
}

/**
 * Split pages into page-bounded chunks and heuristic sections.
 *
 * @param {{ pageNumber: number | null, text: string }[]} pages
 * @param {{ chunkTargetChars?: number, chunkMaxChars?: number }} [options]
 * @returns {{ chunks: object[], sections: object[], charCount: number }}
 */
export function chunkPages(pages, options = {}) {
  if (!Array.isArray(pages)) throw new PaperError('分块输入必须是页面数组。', 'invalid-pages')
  const targetChars = options.chunkTargetChars ?? DEFAULTS.chunkTargetChars
  const maxChars = options.chunkMaxChars ?? DEFAULTS.chunkMaxChars
  if (!Number.isInteger(targetChars) || targetChars < 1 || !Number.isInteger(maxChars) || maxChars < targetChars) {
    throw new PaperError('分块配置无效：需要 1 ≤ chunkTargetChars ≤ chunkMaxChars。', 'invalid-config')
  }

  const chunks = []
  const sections = []
  let currentSection = null
  let sectionCounter = 0
  let charCount = 0
  let pageNumber = null
  let accumulator = null

  const flushChunk = () => {
    if (accumulator === null) return
    const value = accumulator.parts.join('\n').trim()
    const section = accumulator.section
    const chunkPageNumber = accumulator.pageNumber
    accumulator = null
    if (!value) return
    const chunkIndex = chunks.length
    chunks.push({
      chunkId: `c${String(chunkIndex).padStart(4, '0')}`,
      chunkIndex,
      text: value,
      sectionId: section?.sectionId ?? null,
      pageNumber: chunkPageNumber,
    })
    if (section !== null && section.startChunkIndex === undefined) section.startChunkIndex = chunkIndex
  }

  const openSection = heading => {
    if (currentSection !== null) {
      currentSection.endChunkIndex = chunks.length - 1
      if (currentSection.startChunkIndex === undefined) sections.pop()
    }
    sectionCounter += 1
    currentSection = {
      sectionId: `s${String(sectionCounter).padStart(3, '0')}`,
      title: heading.title,
      level: heading.level,
      startChunkIndex: undefined,
      endChunkIndex: undefined,
      confidence: heading.confidence,
      isReferences: heading.isReferences,
    }
    sections.push(currentSection)
  }

  const appendBlock = (text, isHeading) => {
    if (accumulator === null) {
      accumulator = {
        parts: [text],
        section: currentSection,
        pageNumber,
        hasBody: !isHeading,
      }
      return
    }
    const currentLength = accumulator.parts.reduce((sum, part) => sum + part.length, 0)
      + accumulator.parts.length - 1
    const nextLength = currentLength + 1 + text.length
    const limit = accumulator.hasBody ? targetChars : maxChars
    if (nextLength <= limit) {
      accumulator.parts.push(text)
      if (!isHeading) accumulator.hasBody = true
      return
    }
    flushChunk()
    accumulator = {
      parts: [text],
      section: currentSection,
      pageNumber,
      hasBody: !isHeading,
    }
  }

  for (const page of pages) {
    const text = normalizeDocumentText(page?.text)
    pageNumber = Number.isInteger(page?.pageNumber) ? page.pageNumber : null
    charCount += text.length
    if (!text) continue
    for (const block of pageBlocks(text, pageNumber)) {
      if (block.type === 'heading') {
        flushChunk()
        openSection(block.heading)
        appendBlock(block.text, true)
        continue
      }
      if (block.text.length > maxChars) {
        flushChunk()
        for (const piece of splitLongBlock(block.text, maxChars)) appendBlock(piece, false)
      } else {
        appendBlock(block.text, false)
      }
    }
    flushChunk()
  }
  flushChunk()

  if (currentSection !== null) {
    currentSection.endChunkIndex = chunks.length - 1
    if (currentSection.startChunkIndex === undefined) sections.pop()
  }

  return { chunks, sections, charCount }
}
