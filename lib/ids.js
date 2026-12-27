import { createHash } from 'node:crypto'
import { PaperError } from './errors.js'

const CONTENT_HASH = /^[a-f0-9]{64}$/

/**
 * Hash file bytes or text content with SHA-256.
 * @param {Uint8Array | string} content
 * @returns {string} lowercase hex digest
 */
export function hashContent(content) {
  return createHash('sha256').update(content).digest('hex')
}

/**
 * Derive the content-addressed paper id from a SHA-256 hex digest.
 * @param {string} contentHash
 * @returns {string}
 */
export function makePaperId(contentHash) {
  if (typeof contentHash !== 'string' || !CONTENT_HASH.test(contentHash)) {
    throw new PaperError('论文内容哈希无效。', 'invalid-content-hash')
  }
  return `p_${contentHash.slice(0, 16)}`
}
