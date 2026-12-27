/** Test helper for constructing minimal PaperRecord-like objects. */

export const HASH = 'a'.repeat(64)

export function makePaper({ chunks, sections = [], sourceKind = 'pdf', title = 'Test paper' }) {
  return {
    version: 1,
    paperId: 'p_0123456789abcdef',
    title,
    sourceKind,
    contentHash: HASH,
    createdAt: '2026-01-01T00:00:00.000Z',
    charCount: chunks.reduce((sum, chunk) => sum + chunk.text.length, 0),
    pageCount: sourceKind === 'pdf' ? chunks.length : 0,
    sections,
    chunks: chunks.map((chunk, index) => ({
      chunkId: `c${String(index).padStart(4, '0')}`,
      chunkIndex: index,
      sectionId: null,
      pageNumber: sourceKind === 'pdf' ? index + 1 : null,
      ...chunk,
    })),
    warnings: [],
  }
}
