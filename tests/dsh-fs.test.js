import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileWithFs } from '../lib/dsh-fs.js'

function makeFs({ stat, bytes = Buffer.from('hello'), failRead } = {}) {
  const calls = []
  const fs = {
    async resolve(filePath, options) {
      calls.push(['resolve', filePath, options])
      return { targetKey: `target:${filePath}`, displayPath: filePath }
    },
    async stat(target, signal) {
      calls.push(['stat', target, signal])
      return stat === undefined ? { version: 'v1', type: 'file', size: bytes.length } : stat
    },
    async readBytes(target, signal, maxBytes) {
      calls.push(['readBytes', target, signal, maxBytes])
      if (failRead !== undefined) throw failRead
      return bytes
    },
  }
  return { fs, calls }
}

test('reads through the DSH filesystem service with the resolved cwd', async () => {
  const { fs, calls } = makeFs()
  const signal = new AbortController().signal
  const result = await readFileWithFs({ fs, path: 'paper.pdf', cwd: 'C:/work', signal, maxBytes: 1234 })
  assert.equal(result.bytes.toString(), 'hello')
  assert.equal(result.displayPath, 'paper.pdf')
  assert.deepEqual(calls[0], ['resolve', 'paper.pdf', { cwd: 'C:/work', signal }])
  assert.equal(calls[2][3], 1234)
})

test('reports missing files clearly', async () => {
  const { fs, calls } = makeFs({ stat: undefined })
  // Patch the helper's undefined fallback: explicitly return undefined for this test.
  fs.stat = async (...args) => { calls.push(['stat', ...args]); return undefined }
  await assert.rejects(
    () => readFileWithFs({ fs, path: 'nope.pdf', cwd: 'C:/work', maxBytes: 10 }),
    /找不到论文文件/,
  )
  assert.ok(!calls.some(call => call[0] === 'readBytes'))
})

test('rejects directories and oversized files before reading bytes', async () => {
  const directory = makeFs({ stat: { version: 'v1', type: 'directory' } })
  await assert.rejects(() => readFileWithFs({ fs: directory.fs, path: 'papers', maxBytes: 10 }), /不是普通文件/)

  const tooLarge = makeFs({ stat: { version: 'v1', type: 'file', size: 11 } })
  await assert.rejects(() => readFileWithFs({ fs: tooLarge.fs, path: 'big.pdf', maxBytes: 10 }), /超过/)
  assert.ok(!tooLarge.calls.some(call => call[0] === 'readBytes'))
})

test('requires a filesystem service and maps a service-level too-large error', async () => {
  await assert.rejects(() => readFileWithFs({ fs: undefined, path: 'paper.pdf', maxBytes: 10 }), /文件访问/)

  const tooLarge = makeFs({ failRead: Object.assign(new Error('too big'), { code: 'FS_TOO_LARGE' }) })
  await assert.rejects(() => readFileWithFs({ fs: tooLarge.fs, path: 'big.pdf', maxBytes: 10 }), /超过/)
})

test('validates path and maxBytes arguments', async () => {
  const { fs } = makeFs()
  await assert.rejects(() => readFileWithFs({ fs, path: '', maxBytes: 10 }), /路径/)
  await assert.rejects(() => readFileWithFs({ fs, path: 'paper.pdf', maxBytes: 0 }), /maxBytes/)
})
