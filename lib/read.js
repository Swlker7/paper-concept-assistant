import { DEFAULTS } from './config.js'
import { PaperError } from './errors.js'

/**
 * Read one chunk, optionally with its immediate neighbors, under a character budget.
 *
 * @param {object} paper
 * @param {{ chunkId: string, neighborCount?: number, maxReadChars?: number }} options
 */
export function readChunks(paper, options = {}) {
  if (!paper || !Array.isArray(paper.chunks)) {
    throw new PaperError('论文记录无效：缺少文本块。', 'invalid-paper')
  }
  const { chunkId } = options
  if (typeof chunkId !== 'string' || chunkId.trim().length === 0) {
    throw new PaperError('chunkId 不能为空；请改用 paper_locate 返回的 chunkId。', 'invalid-chunk-id')
  }
  const neighborCount = options.neighborCount ?? 0
  if (!Number.isInteger(neighborCount) || neighborCount < 0 || neighborCount > 1) {
    throw new PaperError('neighborCount 必须是 0 或 1。', 'invalid-neighbor-count')
  }
  const maxReadChars = options.maxReadChars ?? DEFAULTS.maxReadChars
  if (!Number.isInteger(maxReadChars) || maxReadChars < 1) {
    throw new PaperError('maxReadChars 必须是正整数。', 'invalid-config')
  }

  const index = paper.chunks.findIndex(chunk => chunk?.chunkId === chunkId)
  if (index < 0) {
    throw new PaperError(`找不到 chunk：${chunkId}。请先用 paper_locate 获取合法的 chunkId。`, 'chunk-not-found')
  }
  const chunks = paper.chunks
  const sections = new Map()
  for (const section of Array.isArray(paper.sections) ? paper.sections : []) {
    if (section && typeof section.sectionId === 'string') sections.set(section.sectionId, section)
  }

  const requested = chunks[index]
  const requestedText = typeof requested.text === 'string' ? requested.text : ''
  const requestedTruncated = requestedText.length > maxReadChars
  const selected = new Map()
  selected.set(index, {
    text: requestedTruncated ? requestedText.slice(0, maxReadChars) : requestedText,
  })
  let remaining = maxReadChars - (requestedTruncated ? maxReadChars : requestedText.length)
  let truncated = requestedTruncated

  if (neighborCount > 0) {
    for (const neighborIndex of [index - 1, index + 1]) {
      if (neighborIndex < 0 || neighborIndex >= chunks.length) continue
      const neighbor = chunks[neighborIndex]
      const text = typeof neighbor?.text === 'string' ? neighbor.text : ''
      if (text.length <= remaining) {
        selected.set(neighborIndex, { text })
        remaining -= text.length
      } else {
        truncated = true
      }
    }
  }

  const items = [...selected.entries()]
    .sort(([left], [right]) => left - right)
    .map(([chunkIndex, entry]) => {
      const chunk = chunks[chunkIndex]
      const section = chunk?.sectionId ? sections.get(chunk.sectionId) : undefined
      return {
        chunkId: chunk.chunkId,
        chunkIndex: Number.isInteger(chunk.chunkIndex) ? chunk.chunkIndex : chunkIndex,
        pageNumber: Number.isInteger(chunk.pageNumber) ? chunk.pageNumber : null,
        sectionTitle: section?.title ?? null,
        text: entry.text,
      }
    })

  return {
    chunks: items,
    truncated,
    prevChunkId: chunks[index - 1]?.chunkId ?? null,
    nextChunkId: chunks[index + 1]?.chunkId ?? null,
  }
}
