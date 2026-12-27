import os from 'node:os'
import path from 'node:path'
import { PaperError } from './errors.js'

/** Default limits and sizes for Paper Concept Assistant V1. */
export const DEFAULTS = Object.freeze({
  maxPdfBytes: 50 * 1024 * 1024,
  maxTextChars: 2_000_000,
  maxLocateResults: 8,
  maxLocateLimit: 20,
  maxSnippetChars: 700,
  maxReadChars: 6000,
  chunkTargetChars: 1200,
  chunkMaxChars: 2000,
  parseTimeoutMs: 120_000,
  minPdfTextChars: 100,
  minConceptChars: 2,
  maxQuoteChars: 4000,
})

const NUMERIC_KEYS = Object.keys(DEFAULTS)

/**
 * Merge user configuration with defaults and validate the limit relationships.
 * Unknown keys are ignored so newer DSH profiles do not break this plugin.
 *
 * @param {Record<string, unknown> | undefined | null} raw
 * @returns {typeof DEFAULTS & { pythonPath?: string, storeDir?: string }}
 */
export function resolveConfig(raw) {
  const config = { ...DEFAULTS }
  if (raw !== undefined && raw !== null && typeof raw !== 'object') {
    throw new PaperError('插件配置必须是一个对象。', 'invalid-config')
  }
  for (const key of NUMERIC_KEYS) {
    const value = raw?.[key]
    if (value === undefined) continue
    if (!Number.isInteger(value) || value < 1) {
      throw new PaperError(`配置项 ${key} 必须是正整数。`, 'invalid-config')
    }
    config[key] = value
  }
  if (config.maxLocateResults > config.maxLocateLimit) {
    config.maxLocateResults = config.maxLocateLimit
  }
  if (config.chunkTargetChars > config.chunkMaxChars) {
    config.chunkTargetChars = config.chunkMaxChars
  }
  for (const key of ['pythonPath', 'storeDir']) {
    const value = raw?.[key]
    if (value === undefined) continue
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new PaperError(`配置项 ${key} 必须是非空字符串。`, 'invalid-config')
    }
    config[key] = value
  }
  return config
}

/**
 * Default plugin data directory for parsed papers.
 *
 * @param {{ storeDir?: string, env?: NodeJS.ProcessEnv, home?: string }} [options]
 * @returns {string}
 */
export function resolveStoreDir({ storeDir, env = process.env, home = os.homedir() } = {}) {
  if (typeof storeDir === 'string' && storeDir.trim().length > 0) return path.resolve(storeDir)
  const dshHome = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim().length > 0
    ? env.DSH_HOME
    : path.join(home, '.dsh')
  return path.join(dshHome, 'paper-concept-assistant', 'papers')
}
