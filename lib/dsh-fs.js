import { PaperError } from './errors.js'

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) {
    const value = bytes / (1024 * 1024)
    return `${Number.isInteger(value) ? value : value.toFixed(1)} MB`
  }
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} 字节`
}

/**
 * Read a user-provided paper file through the DSH filesystem seam.
 * This keeps resolution inside the session's execution world and honors its cwd.
 *
 * @param {{ fs: any, path: string, cwd?: string, signal?: AbortSignal, maxBytes: number }} options
 * @returns {Promise<{ bytes: Uint8Array, displayPath: string }>}
 */
export async function readFileWithFs({ fs, path: filePath, cwd, signal, maxBytes }) {
  if (fs === undefined || fs === null
    || typeof fs.resolve !== 'function' || typeof fs.stat !== 'function' || typeof fs.readBytes !== 'function') {
    throw new PaperError('当前环境没有文件访问服务，无法读取论文文件。请直接粘贴论文文本。', 'fs-unavailable')
  }
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    throw new PaperError('论文文件路径不能为空。', 'invalid-path')
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new PaperError('读取文件的 maxBytes 必须是正整数。', 'invalid-config')
  }

  const target = await fs.resolve(filePath, { cwd, signal })
  const info = await fs.stat(target, signal)
  if (info === undefined) {
    throw new PaperError(`找不到论文文件：${filePath}。请检查路径，或在对话里重新上传 PDF。`, 'not-found')
  }
  if (info.type !== 'file') {
    throw new PaperError(`论文路径不是普通文件：${filePath}。`, 'not-file')
  }
  if (Number.isFinite(info.size) && info.size > maxBytes) {
    throw new PaperError(`论文文件超过 ${formatBytes(maxBytes)} 上限，V1 不处理该文件。`, 'too-large')
  }

  let bytes
  try {
    bytes = await fs.readBytes(target, signal, maxBytes)
  } catch (error) {
    if (error?.code === 'FS_TOO_LARGE') {
      throw new PaperError(`论文文件超过 ${formatBytes(maxBytes)} 上限，V1 不处理该文件。`, 'too-large', { cause: error })
    }
    throw error
  }
  return { bytes, displayPath: target.displayPath ?? filePath }
}
