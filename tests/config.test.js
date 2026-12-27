import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { DEFAULTS, resolveConfig, resolveStoreDir } from '../lib/config.js'

test('resolveConfig fills defaults and validates numeric overrides', () => {
  assert.deepEqual(resolveConfig(undefined), DEFAULTS)
  const config = resolveConfig({ maxSnippetChars: 400, pythonPath: 'C:/python.exe', storeDir: 'data' })
  assert.equal(config.maxSnippetChars, 400)
  assert.equal(config.pythonPath, 'C:/python.exe')
  assert.equal(config.storeDir, 'data')
  assert.equal(resolveConfig({ maxLocateResults: 100 }).maxLocateResults, DEFAULTS.maxLocateLimit)
  assert.equal(resolveConfig({ chunkTargetChars: 5000, chunkMaxChars: 2000 }).chunkTargetChars, 2000)

  assert.throws(() => resolveConfig({ maxSnippetChars: 0 }), /maxSnippetChars/)
  assert.throws(() => resolveConfig({ maxTextChars: 1.5 }), /maxTextChars/)
  assert.throws(() => resolveConfig({ pythonPath: '   ' }), /pythonPath/)
  assert.throws(() => resolveConfig('not-an-object'), /对象/)
})

test('resolveStoreDir prefers explicit config then DSH_HOME then the home fallback', () => {
  assert.equal(
    resolveStoreDir({ storeDir: 'C:/custom/data', env: { DSH_HOME: 'C:/dsh' }, home: 'C:/home' }),
    path.resolve('C:/custom/data'),
  )
  assert.equal(
    resolveStoreDir({ env: { DSH_HOME: 'C:/dsh' }, home: 'C:/home' }),
    path.join('C:/dsh', 'paper-concept-assistant', 'papers'),
  )
  assert.equal(
    resolveStoreDir({ env: {}, home: 'C:/home' }),
    path.join('C:/home', '.dsh', 'paper-concept-assistant', 'papers'),
  )
})
