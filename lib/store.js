import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { PaperError } from './errors.js'

const PAPER_ID = /^p_[a-f0-9]{16}$/
const CONTENT_HASH = /^[a-f0-9]{64}$/

function assertPaperId(paperId) {
  if (typeof paperId !== 'string' || !PAPER_ID.test(paperId)) {
    throw new PaperError('paperId 格式无效；它应来自 paper_ingest 的返回值。', 'invalid-paper-id')
  }
}

function validateRecord(record, expectedId) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw new PaperError('论文记录必须是对象。', 'invalid-record')
  }
  assertPaperId(record.paperId)
  if (expectedId !== undefined && record.paperId !== expectedId) {
    throw new PaperError('论文记录与请求的 paperId 不一致。', 'invalid-record')
  }
  if (record.version !== 1) throw new PaperError('论文记录的版本不受支持。', 'invalid-record')
  if (typeof record.title !== 'string') throw new PaperError('论文记录缺少 title。', 'invalid-record')
  if (record.sourceKind !== 'pdf' && record.sourceKind !== 'text') {
    throw new PaperError('论文记录缺少合法的 sourceKind。', 'invalid-record')
  }
  if (typeof record.contentHash !== 'string' || !CONTENT_HASH.test(record.contentHash)) {
    throw new PaperError('论文记录缺少合法的 contentHash。', 'invalid-record')
  }
  if (typeof record.createdAt !== 'string') throw new PaperError('论文记录缺少 createdAt。', 'invalid-record')
  if (!Number.isInteger(record.charCount) || record.charCount < 0) {
    throw new PaperError('论文记录缺少合法的 charCount。', 'invalid-record')
  }
  if (!Array.isArray(record.sections) || !Array.isArray(record.chunks)) {
    throw new PaperError('论文记录缺少 sections/chunks 数组。', 'invalid-record')
  }
  if (!Array.isArray(record.warnings)) {
    throw new PaperError('论文记录缺少 warnings 数组。', 'invalid-record')
  }
  for (const section of record.sections) {
    if (section === null || typeof section !== 'object' || typeof section.sectionId !== 'string' || typeof section.title !== 'string') {
      throw new PaperError('论文记录包含无效的 section。', 'invalid-record')
    }
  }
  for (const chunk of record.chunks) {
    if (chunk === null || typeof chunk !== 'object' || typeof chunk.chunkId !== 'string' || typeof chunk.text !== 'string') {
      throw new PaperError('论文记录包含无效的 chunk。', 'invalid-record')
    }
  }
  return record
}

/** Persistent store for parsed PaperRecord objects, keyed by content-addressed paper id. */
export class PaperStore {
  /**
   * @param {{ dir: string }} options
   */
  constructor({ dir }) {
    if (typeof dir !== 'string' || dir.trim().length === 0) {
      throw new PaperError('论文存储目录不能为空。', 'invalid-store-dir')
    }
    this.dir = dir
    this.cache = new Map()
  }

  fileFor(paperId) {
    assertPaperId(paperId)
    return path.join(this.dir, `${paperId}.json`)
  }

  /**
   * @param {string} paperId
   * @returns {Promise<object | undefined>}
   */
  async get(paperId) {
    assertPaperId(paperId)
    const cached = this.cache.get(paperId)
    if (cached !== undefined) return cached

    let raw
    try {
      raw = await readFile(this.fileFor(paperId), 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return undefined
      throw error
    }
    let record
    try {
      record = JSON.parse(raw)
    } catch (error) {
      throw new PaperError(`论文记录已损坏，无法解析：${paperId}`, 'corrupt-record', { cause: error })
    }
    validateRecord(record, paperId)
    this.cache.set(paperId, record)
    return record
  }

  /**
   * Store an immutable paper record. Existing content-addressed entries are not overwritten.
   * @param {object} record
   * @returns {Promise<{ created: boolean }>}
   */
  async put(record) {
    validateRecord(record)
    const { paperId } = record
    const cached = this.cache.get(paperId)
    if (cached !== undefined) return { created: false }

    try {
      const existing = await this.get(paperId)
      if (existing !== undefined) return { created: false }
    } catch (error) {
      if (!(error instanceof PaperError)) throw error
      throw error
    }

    await mkdir(this.dir, { recursive: true })
    const file = this.fileFor(paperId)
    const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
    await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
    try {
      await rename(temporary, file)
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined)
      if (error?.code === 'EEXIST' || error?.code === 'EPERM') {
        const existing = await this.get(paperId)
        if (existing !== undefined) return { created: false }
      }
      throw error
    }
    this.cache.set(paperId, record)
    return { created: true }
  }
}
