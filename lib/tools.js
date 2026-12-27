import { readFileWithFs } from './dsh-fs.js'
import { PaperError } from './errors.js'
import { locateConcept } from './locate.js'
import { readChunks } from './read.js'
import { verifyQuote } from './verify.js'

const nullableString = () => ({ oneOf: [{ type: 'string' }, { type: 'null' }] })
const nullableInteger = () => ({ oneOf: [{ type: 'integer' }, { type: 'null' }] })
const textBlock = text => [{ type: 'text', text }]

function service(ctx, name) {
  return ctx !== null && typeof ctx === 'object' && typeof ctx.get === 'function' ? ctx.get(name) : undefined
}

function requireArgs(args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new PaperError('工具参数必须是对象。', 'invalid-input')
  }
  return args
}

function resolveCwd(ctx, exec) {
  const agent = exec?.agent
  if (!agent) return undefined
  const sessions = service(ctx, 'sessions')
  if (!sessions || typeof sessions.get !== 'function') return undefined
  const session = sessions.get(agent.id)
  if (!session) return undefined
  const workingDirectory = service(ctx, 'workingDirectory')
  if (!workingDirectory || typeof workingDirectory.get !== 'function') return undefined
  return workingDirectory.get(session)
}

async function loadPaper(store, paperId) {
  if (typeof paperId !== 'string' || paperId.trim().length === 0) {
    throw new PaperError('缺少 paperId；请使用 paper_ingest 返回的 paperId。', 'invalid-paper-id')
  }
  const id = paperId.trim()
  const paper = await store.get(id)
  if (paper === undefined) {
    throw new PaperError(`找不到论文记录：${id}。请先调用 paper_ingest，或核对 paperId。`, 'paper-not-found')
  }
  return paper
}

function pageLabel(pageNumber) {
  return Number.isInteger(pageNumber) ? `PDF 第 ${pageNumber} 页` : null
}

function locationLabel(parts) {
  return parts.filter(part => typeof part === 'string' && part.length > 0).join('｜')
}

function renderIngest(_args, value) {
  const lines = [
    `论文：${value.title || '（未命名）'}`,
    `paperId：${value.paperId}`,
    `来源：${value.sourceKind}；页数：${value.pageCount}；章节：${value.sectionCount}；文本块：${value.chunkCount}；字符数：${value.charCount}${value.reused ? '；复用已有记录' : ''}`,
  ]
  for (const warning of value.warnings) lines.push(`警告：${warning}`)
  lines.push(value.note)
  return textBlock(lines.join('\n'))
}

function renderLocate(_args, value) {
  const lines = [
    value.found
      ? `概念「${value.concept}」：共 ${value.totalMatches} 处，返回 ${value.returned} 处（定义候选与首次出现优先）。`
      : `概念「${value.concept}」：在论文中没有找到。`,
  ]
  for (const occurrence of value.occurrences) {
    const location = locationLabel([
      `chunk ${occurrence.chunkId}`,
      pageLabel(occurrence.pageNumber),
      occurrence.sectionTitle,
    ])
    const signal = occurrence.isDefinitionCandidate
      ? `定义候选（${occurrence.definitionReason}）`
      : '一般出现'
    lines.push(`- [${location}] ${signal}；匹配类型：${occurrence.matchKind}`)
    lines.push(`  原文片段：${occurrence.snippet}`)
  }
  lines.push(value.note)
  return textBlock(lines.join('\n'))
}

function renderRead(_args, value) {
  const lines = []
  for (const chunk of value.chunks) {
    const location = locationLabel([
      `chunk ${chunk.chunkId}`,
      pageLabel(chunk.pageNumber),
      chunk.sectionTitle,
    ])
    lines.push(`【${location}】`, chunk.text, '')
  }
  if (value.truncated) lines.push('（达到读取上限，部分内容未返回。）')
  lines.push(`相邻块：前=${value.prevChunkId ?? '无'}；后=${value.nextChunkId ?? '无'}`)
  return textBlock(lines.join('\n').trim())
}

function renderVerify(_args, value) {
  const lines = [
    `引文校验：${value.found ? '在论文中找到' : '未在论文中找到'}；exactMatch=${value.exactMatch}；normalizedMatch=${value.normalizedMatch}；count=${value.count}`,
  ]
  if (value.chunkId !== null) {
    lines.push(`首个位置：${locationLabel([`chunk ${value.chunkId}`, pageLabel(value.pageNumber), value.sectionTitle])}`)
  }
  lines.push(value.message)
  return textBlock(lines.join('\n'))
}

const INGEST_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  required: [
    'paperId', 'title', 'sourceKind', 'pageCount', 'sectionCount',
    'chunkCount', 'charCount', 'reused', 'warnings', 'note',
  ],
  properties: {
    paperId: { type: 'string' },
    title: { type: 'string' },
    sourceKind: { type: 'string', enum: ['pdf', 'text'] },
    pageCount: { type: 'integer' },
    sectionCount: { type: 'integer' },
    chunkCount: { type: 'integer' },
    charCount: { type: 'integer' },
    reused: { type: 'boolean' },
    warnings: { type: 'array', items: { type: 'string' } },
    note: { type: 'string' },
  },
}

const LOCATE_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  required: [
    'paperId', 'concept', 'found', 'matchedForms', 'totalMatches',
    'returned', 'occurrences', 'note',
  ],
  properties: {
    paperId: { type: 'string' },
    concept: { type: 'string' },
    found: { type: 'boolean' },
    matchedForms: { type: 'array', items: { type: 'string' } },
    totalMatches: { type: 'integer' },
    returned: { type: 'integer' },
    occurrences: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'occurrenceId', 'chunkId', 'pageNumber', 'sectionTitle', 'matchedText',
          'matchKind', 'snippet', 'isDefinitionCandidate', 'definitionReason',
        ],
        properties: {
          occurrenceId: { type: 'string' },
          chunkId: { type: 'string' },
          pageNumber: nullableInteger(),
          sectionTitle: nullableString(),
          matchedText: { type: 'string' },
          matchKind: { type: 'string', enum: ['exact', 'case_insensitive', 'normalized', 'variant'] },
          snippet: { type: 'string' },
          isDefinitionCandidate: { type: 'boolean' },
          definitionReason: nullableString(),
        },
      },
    },
    note: { type: 'string' },
  },
}

const READ_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  required: ['paperId', 'chunks', 'truncated', 'prevChunkId', 'nextChunkId'],
  properties: {
    paperId: { type: 'string' },
    chunks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['chunkId', 'chunkIndex', 'pageNumber', 'sectionTitle', 'text'],
        properties: {
          chunkId: { type: 'string' },
          chunkIndex: { type: 'integer' },
          pageNumber: nullableInteger(),
          sectionTitle: nullableString(),
          text: { type: 'string' },
        },
      },
    },
    truncated: { type: 'boolean' },
    prevChunkId: nullableString(),
    nextChunkId: nullableString(),
  },
}

const VERIFY_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  required: [
    'paperId', 'found', 'exactMatch', 'normalizedMatch', 'count',
    'chunkId', 'pageNumber', 'sectionTitle', 'message',
  ],
  properties: {
    paperId: { type: 'string' },
    found: { type: 'boolean' },
    exactMatch: { type: 'boolean' },
    normalizedMatch: { type: 'boolean' },
    count: { type: 'integer' },
    chunkId: nullableString(),
    pageNumber: nullableInteger(),
    sectionTitle: nullableString(),
    message: { type: 'string' },
  },
}

/**
 * Build the DSH ToolDefinitions for Paper Concept Assistant.
 *
 * @param {{ ctx: object, store: import('./store.js').PaperStore, ingestor: { ingest: Function }, config: object }} deps
 */
export function createToolDefinitions({ ctx, store, ingestor, config }) {
  return [
    {
      name: 'paper_ingest',
      description: 'Parse a paper file or plain text into a searchable paper record and return its paperId. Supports text-layer PDFs and UTF-8 text; scanned PDFs and OCR are not supported. Provide exactly one of path or text. Call once per paper and reuse the returned paperId in later calls.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: {
            type: 'string',
            description: 'Path to a paper file (absolute, or relative to the session working directory). Supports text-layer PDFs and plain text.',
          },
          text: {
            type: 'string',
            description: 'Plain paper text when no file is available. Provide exactly one of path or text.',
          },
          title: {
            type: 'string',
            description: 'Optional paper title. Inferred from metadata or the first line when omitted.',
          },
        },
      },
      output: { schema: INGEST_OUTPUT, render: renderIngest },
      isConcurrencySafe: () => false,
      timeoutMs: config.parseTimeoutMs + 30_000,
      execute: async (rawArgs, exec) => {
        const args = requireArgs(rawArgs)
        return await ingestor.ingest(args, {
          signal: exec?.signal,
          pathReader: async ({ path: filePath, maxBytes, signal }) => {
            const cwd = resolveCwd(ctx, exec)
            return await readFileWithFs({
              fs: service(ctx, 'fs'),
              path: filePath,
              cwd,
              signal: signal ?? exec?.signal,
              maxBytes,
            })
          },
        })
      },
    },
    {
      name: 'paper_locate',
      description: 'Search the loaded paper for a concept. Returns a bounded list of occurrences with exact snippets, chunkId, PDF page (or null), section title (or null), and heuristic definition-candidate signals. Use this before explaining a concept. If found is false, do not invent evidence or locations.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['paperId', 'concept'],
        properties: {
          paperId: { type: 'string', description: 'paperId returned by paper_ingest.' },
          concept: {
            type: 'string',
            description: 'Concept to locate, as written by the user; original language and casing are preserved.',
          },
          variants: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional alternative spellings, hyphenations, or acronyms.',
          },
          limit: {
            type: 'integer',
            description: 'Maximum number of occurrences to return (default 8).',
          },
        },
      },
      output: { schema: LOCATE_OUTPUT, render: renderLocate },
      isConcurrencySafe: () => true,
      execute: async (rawArgs, exec) => {
        const args = requireArgs(rawArgs)
        const paper = await loadPaper(store, args.paperId)
        void exec
        const result = locateConcept(paper, {
          concept: args.concept,
          variants: args.variants,
          limit: args.limit ?? config.maxLocateResults,
          maxSnippetChars: config.maxSnippetChars,
          minConceptChars: config.minConceptChars,
        })
        return {
          paperId: paper.paperId,
          concept: result.concept,
          found: result.found,
          matchedForms: result.matchedForms,
          totalMatches: result.totalMatches,
          returned: result.returned,
          occurrences: result.occurrences,
          note: result.found
            ? '以上是候选证据。回答前按需要用 paper_read 读取完整上下文，并保留 chunkId、页码/章节；论文原文与模型推断必须分开标注。'
            : '没有找到这个概念；请明确告知用户，可请用户补充原文片段或提供其他写法。不得编造出现位置或引文。',
        }
      },
    },
    {
      name: 'paper_read',
      description: 'Read the original text of one stored chunk, optionally including its immediate neighbors, to verify wording and context. Use chunkIds returned by paper_locate.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['paperId', 'chunkId'],
        properties: {
          paperId: { type: 'string', description: 'paperId returned by paper_ingest.' },
          chunkId: { type: 'string', description: 'chunkId returned by paper_locate.' },
          neighborCount: {
            type: 'integer',
            description: 'Include adjacent chunks for context (0 or 1; default 0).',
          },
        },
      },
      output: { schema: READ_OUTPUT, render: renderRead },
      isConcurrencySafe: () => true,
      execute: async (rawArgs) => {
        const args = requireArgs(rawArgs)
        const paper = await loadPaper(store, args.paperId)
        const result = readChunks(paper, {
          chunkId: args.chunkId,
          neighborCount: args.neighborCount,
          maxReadChars: config.maxReadChars,
        })
        return { paperId: paper.paperId, ...result }
      },
    },
    {
      name: 'paper_verify',
      description: 'Verify that a proposed quote appears in the loaded paper, verbatim or after normalization. Use before citing paper text that was not copied directly from paper_locate or paper_read; never present an unverified sentence as a paper quote.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['paperId', 'quote'],
        properties: {
          paperId: { type: 'string', description: 'paperId returned by paper_ingest.' },
          quote: {
            type: 'string',
            description: 'Text proposed as a paper quote; keep it short enough to verify exactly.',
          },
        },
      },
      output: { schema: VERIFY_OUTPUT, render: renderVerify },
      isConcurrencySafe: () => true,
      execute: async (rawArgs) => {
        const args = requireArgs(rawArgs)
        const paper = await loadPaper(store, args.paperId)
        const result = verifyQuote(paper, args.quote, { maxQuoteChars: config.maxQuoteChars })
        return { paperId: paper.paperId, ...result }
      },
    },
  ]
}
