import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULTS } from './config.js'
import { PaperError } from './errors.js'

const DEFAULT_HELPER = fileURLToPath(new URL('../scripts/extract_pdf.py', import.meta.url))
const MAX_STDOUT_BYTES = 64 * 1024 * 1024

/**
 * Resolve the Python executable used for PDF extraction.
 * Precedence: explicit config, DSH bundled runtime under $DSH_HOME/dsh-runtimes.
 *
 * @param {{ configured?: string, env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform, home?: string }} [options]
 * @returns {string | null}
 */
export function resolvePythonExecutable({
  configured,
  env = process.env,
  platform = process.platform,
  home = os.homedir(),
} = {}) {
  if (typeof configured === 'string' && configured.trim().length > 0) return configured.trim()

  const dshHome = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim().length > 0
    ? env.DSH_HOME
    : path.join(home, '.dsh')
  const base = path.join(dshHome, 'dsh-runtimes')
  try {
    if (!existsSync(base)) return null
    const runtimes = readdirSync(base, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .sort()
    for (const runtime of runtimes) {
      const candidates = platform === 'win32'
        ? [path.join(base, runtime, 'dependencies', 'python', 'python.exe')]
        : [
            path.join(base, runtime, 'dependencies', 'python', 'bin', 'python3'),
            path.join(base, runtime, 'dependencies', 'python', 'bin', 'python'),
          ]
      for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate
      }
    }
  } catch {
    return null
  }
  return null
}

/**
 * Extract page texts from PDF bytes using the bundled Python helper.
 *
 * @param {{ bytes: Uint8Array, pythonPath?: string, helperPath?: string, timeoutMs?: number, signal?: AbortSignal }} options
 * @returns {Promise<{ pages: string[], metadataTitle?: string, warnings: string[] }>}
 */
export async function extractPdf({
  bytes,
  pythonPath,
  helperPath,
  timeoutMs = DEFAULTS.parseTimeoutMs,
  signal,
} = {}) {
  if (!(bytes instanceof Uint8Array)) {
    throw new PaperError('PDF 数据无效。', 'invalid-pdf')
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new PaperError('PDF 解析超时配置无效。', 'invalid-config')
  }
  const python = resolvePythonExecutable({ configured: pythonPath })
  if (python === null) {
    throw new PaperError(
      '未找到可用的 Python 运行时，无法解析 PDF。请使用 DSH 的运行时，或在插件配置中设置 pythonPath。',
      'python-missing',
    )
  }
  const script = helperPath ?? DEFAULT_HELPER

  return await new Promise((resolve, reject) => {
    let settled = false
    let timedOut = false
    let stdoutBytes = 0
    let stderr = ''
    const stdoutChunks = []
    let timer

    const child = spawn(python, [script], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    })

    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const settle = (fn, value) => {
      if (settled) return
      settled = true
      cleanup()
      fn(value)
    }
    const fail = error => settle(reject, error)
    const kill = () => {
      try {
        child.kill()
      } catch {
        // The process may already have exited.
      }
    }
    const onAbort = () => {
      kill()
    }

    if (signal?.aborted) {
      fail(new PaperError('PDF 解析已取消。', 'aborted', { cause: signal.reason }))
      kill()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    timer = setTimeout(() => {
      timedOut = true
      kill()
    }, timeoutMs)

    child.on('error', error => {
      if (error?.code === 'ENOENT') {
        fail(new PaperError(
          `PDF 解析器启动失败：找不到 Python 可执行文件。请检查 pythonPath 配置（当前值：${python}）。`,
          'python-missing',
          { cause: error },
        ))
      } else {
        fail(new PaperError(`PDF 解析器启动失败：${error?.message ?? String(error)}`, 'parse-failed', { cause: error }))
      }
    })
    child.stdout.on('data', chunk => {
      stdoutBytes += chunk.length
      if (stdoutBytes > MAX_STDOUT_BYTES) {
        fail(new PaperError('PDF 解析结果过大，已取消。', 'parse-failed'))
        kill()
        return
      }
      stdoutChunks.push(chunk)
    })
    child.stderr.on('data', chunk => {
      if (stderr.length < 2000) {
        stderr += chunk.toString('utf8').slice(0, 2000 - stderr.length)
      }
    })
    child.stdin.on('error', () => {
      // The child can exit before consuming all input; the close handler reports the real outcome.
    })
    child.on('close', (code, exitSignal) => {
      if (settled) return
      if (timedOut) {
        fail(new PaperError(`PDF 解析超时（超过 ${timeoutMs} 毫秒）。`, 'timeout'))
        return
      }
      if (signal?.aborted) {
        fail(new PaperError('PDF 解析已取消。', 'aborted', { cause: signal.reason }))
        return
      }
      if (code !== 0) {
        const detail = stderr.trim().length > 0 ? ` 解析器输出：${stderr.trim().slice(0, 500)}` : ''
        fail(new PaperError(
          `PDF 解析失败：解析器异常退出（${exitSignal ?? `退出码 ${code}`}）。${detail}`.trim(),
          'parse-failed',
        ))
        return
      }

      let parsed
      try {
        parsed = JSON.parse(Buffer.concat(stdoutChunks).toString('utf8'))
      } catch (error) {
        fail(new PaperError('PDF 解析失败：解析器返回了无法识别的结果。', 'parse-failed', { cause: error }))
        return
      }
      if (parsed?.ok !== true) {
        const codeName = typeof parsed?.code === 'string' ? parsed.code : 'parse-failed'
        const message = typeof parsed?.message === 'string' && parsed.message.length > 0
          ? parsed.message
          : 'PDF 解析失败，请检查文件是否完整后再试。'
        const mappedCode = codeName === 'dependency-missing' ? 'python-missing' : codeName
        fail(new PaperError(message, mappedCode))
        return
      }
      if (!Array.isArray(parsed.pages) || parsed.pages.some(page => typeof page !== 'string')) {
        fail(new PaperError('PDF 解析失败：解析结果缺少页面文本。', 'parse-failed'))
        return
      }
      const warnings = Array.isArray(parsed.warnings)
        ? parsed.warnings.filter(item => typeof item === 'string')
        : []
      settle(resolve, {
        pages: parsed.pages,
        metadataTitle: typeof parsed.metadataTitle === 'string' && parsed.metadataTitle.trim().length > 0
          ? parsed.metadataTitle.trim()
          : undefined,
        warnings,
      })
    })

    child.stdin.end(Buffer.from(bytes))
  })
}
