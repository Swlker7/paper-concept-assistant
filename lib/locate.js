import { PaperError } from './errors.js'
import { DEFAULTS } from './config.js'
import {
  escapeRegExp, isCjk, isWordLike, normalizeForMatch, normalizeTerm,
} from './normalize.js'

const MATCH_KIND_PRIORITY = Object.freeze({
  exact: 4,
  case_insensitive: 3,
  normalized: 2,
  variant: 1,
})

const AFTER_PATTERNS = [
  [/^\s*(?:is|are)\s+(?:defined|referred\s+to|known|called|termed|described)\s+(?:as\b)?/i, 'is defined as'],
  [/^\s*(?:refers?\s+to|means?|denotes?)\b/i, 'refers to'],
  [/^\s*(?:是指|指的是|定义为|被定义为|称为|被称为|又称)/u, '是指 / 定义为 / 称为'],
  [/^\s*[,;—–-]\s*(?:also\s+)?(?:called|known\s+as|defined\s+as)\b/i, 'defined as (appositive)'],
  [/^\s*\(\s*(?:also\s+)?(?:called|known\s+as|i\.e\.)/i, '括号补充说明'],
  [/^\s*[:：]\s+\S/u, '术语后接冒号'],
]

const BEFORE_PATTERNS = [
  [
    /\b(?:we|the authors?|this (?:paper|work|study)|authors?)\s+(?:\w+\s+)?(?:defin(?:e|es|ed)|call(?:s|ed)?|term(?:s|ed)?|name(?:s|d)?|introduc(?:e|es|ed)|coin(?:s|ed)?)\b[^.!?]{0,40}$/i,
    'we define / call / term',
  ],
  [/\b(?:also\s+)?(?:called|termed|named|dubbed|referred\s+to\s+as|known\s+as)\s*(?:the\s+|a\s+|an\s+)?$/i, 'called / known as'],
  [/(?:所谓|称为|称作|定义为|记作|记为|即)\s*$/u, '所谓 / 称为 / 定义为'],
]

function trimToTerm(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function definitionSignal(before, after) {
  for (const [pattern, label] of AFTER_PATTERNS) {
    if (pattern.test(after)) return label
  }
  for (const [pattern, label] of BEFORE_PATTERNS) {
    if (pattern.test(before)) return label
  }
  return null
}

function termRegex(term) {
  let prefix = ''
  let suffix = ''
  const first = term.charAt(0)
  const last = term.charAt(term.length - 1)
  if (isWordLike(first) && !isCjk(first)) prefix = '(?<![\\p{L}\\p{N}])'
  if (isWordLike(last) && !isCjk(last)) suffix = '(?![\\p{L}\\p{N}])'
  return new RegExp(`${prefix}${escapeRegExp(term)}${suffix}`, 'gu')
}

function classifyMatch(term, raw) {
  if (term.kind === 'variant') return 'variant'
  if (raw === term.raw) return 'exact'
  if (raw.toLowerCase() === term.raw.toLowerCase()) return 'case_insensitive'
  return 'normalized'
}

function makeSnippet(text, rawStart, rawEnd, maxSnippetChars) {
  const raw = text.slice(rawStart, rawEnd)
  if (raw.length > maxSnippetChars) return `${raw.slice(0, Math.max(0, maxSnippetChars - 1))}…`

  const totalBudget = maxSnippetChars - raw.length
  const contextBudget = Math.max(0, totalBudget - 2)
  const leftBudget = Math.floor(contextBudget / 2)
  const rightBudget = contextBudget - leftBudget
  const leftStart = Math.max(0, rawStart - leftBudget)
  const rightEnd = Math.min(text.length, rawEnd + rightBudget)
  const leftCut = leftStart > 0
  const rightCut = rightEnd < text.length
  const snippet = [
    leftCut ? '…' : '',
    text.slice(leftStart, rawStart),
    raw,
    text.slice(rawEnd, rightEnd),
    rightCut ? '…' : '',
  ].join('')
  return snippet.trim()
}

function sectionMapOf(paper) {
  const map = new Map()
  for (const section of Array.isArray(paper.sections) ? paper.sections : []) {
    if (section && typeof section.sectionId === 'string') map.set(section.sectionId, section)
  }
  return map
}

/**
 * Locate all occurrences of a concept in a paper and return the most useful bounded set.
 *
 * @param {object} paper PaperRecord-like object
 * @param {{ concept: string, variants?: string[], limit?: number, maxSnippetChars?: number, minConceptChars?: number }} options
 */
export function locateConcept(paper, options = {}) {
  if (!paper || !Array.isArray(paper.chunks)) {
    throw new PaperError('论文记录无效：缺少文本块。', 'invalid-paper')
  }
  if (typeof options.concept !== 'string') {
    throw new PaperError('概念名称必须是字符串。', 'invalid-concept')
  }
  const rawConcept = trimToTerm(options.concept)
  const concept = normalizeTerm(rawConcept)
  const minChars = options.minConceptChars ?? DEFAULTS.minConceptChars
  if (concept.length === 0) throw new PaperError('概念不能为空。', 'invalid-concept')
  if ([...concept].length < minChars) {
    throw new PaperError(`概念太短（至少 ${minChars} 个字符）。请提供更具体的术语。`, 'invalid-concept')
  }

  const limit = options.limit ?? DEFAULTS.maxLocateResults
  if (!Number.isInteger(limit) || limit < 1 || limit > DEFAULTS.maxLocateLimit) {
    throw new PaperError(`limit 必须是 1 到 ${DEFAULTS.maxLocateLimit} 之间的整数。`, 'invalid-limit')
  }
  const maxSnippetChars = options.maxSnippetChars ?? DEFAULTS.maxSnippetChars
  if (!Number.isInteger(maxSnippetChars) || maxSnippetChars < 20) {
    throw new PaperError('maxSnippetChars 必须是不小于 20 的整数。', 'invalid-config')
  }

  const terms = [{ kind: 'concept', raw: rawConcept, term: concept }]
  if (options.variants !== undefined) {
    if (!Array.isArray(options.variants)) {
      throw new PaperError('variants 必须是字符串数组。', 'invalid-variants')
    }
    for (const value of options.variants) {
      if (typeof value !== 'string') continue
      const raw = trimToTerm(value)
      const term = normalizeTerm(raw)
      if (term.length === 0) continue
      terms.push({ kind: 'variant', raw, term })
    }
  }

  const sections = sectionMapOf(paper)
  const found = []
  const seen = new Map()

  for (const chunk of paper.chunks) {
    if (!chunk || typeof chunk.text !== 'string') continue
    const normalized = normalizeForMatch(chunk.text)
    if (normalized.text.length === 0) continue
    const section = chunk.sectionId ? sections.get(chunk.sectionId) : undefined
    const sectionTitle = section?.title ?? null
    const pageNumber = Number.isInteger(chunk.pageNumber) ? chunk.pageNumber : null
    const sectionMentionsConcept = typeof sectionTitle === 'string'
      && normalizeTerm(sectionTitle).includes(concept)
    const headingOnly = typeof sectionTitle === 'string' && chunk.text.trim() === sectionTitle.trim()

    for (const term of terms) {
      if (term.term.length === 0) continue
      const regex = termRegex(term.term)
      for (const match of normalized.text.matchAll(regex)) {
        const normalizedStart = match.index
        const normalizedEnd = normalizedStart + match[0].length
        if (normalizedEnd <= normalizedStart) continue
        const rawStart = normalized.starts[normalizedStart]
        const rawEnd = normalized.ends[normalizedEnd - 1]
        if (!Number.isInteger(rawStart) || !Number.isInteger(rawEnd) || rawEnd <= rawStart) continue
        const key = `${chunk.chunkId}:${rawStart}:${rawEnd}`
        const raw = chunk.text.slice(rawStart, rawEnd)
        const matchKind = classifyMatch(term, raw)
        const existing = seen.get(key)
        if (existing !== undefined) {
          if (MATCH_KIND_PRIORITY[matchKind] > MATCH_KIND_PRIORITY[existing.matchKind]) {
            existing.matchKind = matchKind
          }
          continue
        }

        const reason = definitionSignal(
          chunk.text.slice(Math.max(0, rawStart - 120), rawStart),
          chunk.text.slice(rawEnd, Math.min(chunk.text.length, rawEnd + 180)),
        )
        const occurrence = {
          occurrenceId: `o_${chunk.chunkId}_${rawStart}_${rawEnd}`,
          chunkId: chunk.chunkId,
          pageNumber,
          sectionTitle,
          matchedText: raw,
          matchKind,
          snippet: makeSnippet(chunk.text, rawStart, rawEnd, maxSnippetChars),
          isDefinitionCandidate: reason !== null,
          definitionReason: reason,
          // Internal fields used for ranking and then removed from the public result.
          _chunkIndex: Number.isInteger(chunk.chunkIndex) ? chunk.chunkIndex : 0,
          _rawStart: rawStart,
          _rawEnd: rawEnd,
          _isReferences: section?.isReferences === true,
          _isSectionTitleMention: sectionMentionsConcept,
          _isHeadingOnly: headingOnly,
          _matchedText: raw,
        }
        seen.set(key, occurrence)
        found.push(occurrence)
      }
    }
  }

  const documentOrder = found.slice().sort((left, right) => (
    left._chunkIndex - right._chunkIndex || left._rawStart - right._rawStart
  ))
  const first = documentOrder[0]
  const matchedForms = []
  const seenForms = new Set()
  for (const occurrence of documentOrder) {
    if (!seenForms.has(occurrence._matchedText)) {
      seenForms.add(occurrence._matchedText)
      matchedForms.push(occurrence._matchedText)
    }
  }

  const ranked = found.slice().sort((left, right) => {
    const score = occurrence => (occurrence.isDefinitionCandidate ? 4 : 0)
      + (occurrence === first ? 3 : 0)
      + (occurrence._isSectionTitleMention && !occurrence._isHeadingOnly ? 2 : 0)
      - (occurrence._isHeadingOnly ? 2 : 0)
      - (occurrence._isReferences ? 3 : 0)
    return score(right) - score(left)
      || left._chunkIndex - right._chunkIndex
      || left._rawStart - right._rawStart
  })

  // Repeated hits inside one chunk crowd out other evidence. Prefer at most two
  // per chunk, then fill any remaining slots from the ranked list.
  const selected = []
  const perChunk = new Map()
  for (const occurrence of ranked) {
    if (selected.length >= limit) break
    const count = perChunk.get(occurrence.chunkId) ?? 0
    if (count >= 2) continue
    selected.push(occurrence)
    perChunk.set(occurrence.chunkId, count + 1)
  }
  if (selected.length < limit) {
    const picked = new Set(selected)
    for (const occurrence of ranked) {
      if (selected.length >= limit) break
      if (picked.has(occurrence)) continue
      selected.push(occurrence)
    }
  }

  const occurrences = selected.map(occurrence => ({
    occurrenceId: occurrence.occurrenceId,
    chunkId: occurrence.chunkId,
    pageNumber: occurrence.pageNumber,
    sectionTitle: occurrence.sectionTitle,
    matchedText: occurrence.matchedText,
    matchKind: occurrence.matchKind,
    snippet: occurrence.snippet,
    isDefinitionCandidate: occurrence.isDefinitionCandidate,
    definitionReason: occurrence.definitionReason,
  }))

  return {
    concept: rawConcept,
    found: occurrences.length > 0,
    matchedForms,
    totalMatches: found.length,
    returned: occurrences.length,
    occurrences,
  }
}
