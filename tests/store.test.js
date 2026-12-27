import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PaperStore } from '../lib/store.js'
import { hashContent, makePaperId } from '../lib/ids.js'
import { makePaper } from './helpers/paper.js'

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pca-store-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function samplePaper(idSuffix = '0123456789abcdef') {
  const paper = makePaper({ chunks: [{ text: 'Distribution shift is discussed here.' }] })
  return { ...paper, paperId: `p_${idSuffix}`, contentHash: idSuffix.repeat(4) }
}

test('hashes content and derives stable paper ids', () => {
  const hash = hashContent(Buffer.from('hello'))
  assert.equal(hash, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
  assert.equal(makePaperId(hash), 'p_2cf24dba5fb0a30e')
  assert.notEqual(hashContent('hello'), hashContent('hello!'))
  assert.equal(hashContent('hello'), hash)
})

test('persists, reloads and deduplicates paper records', async t => {
  const dir = await tempDir(t)
  const store = new PaperStore({ dir })
  const paper = samplePaper()

  const first = await store.put(paper)
  assert.deepEqual(first, { created: true })
  assert.deepEqual(await store.get(paper.paperId), paper)

  const files = await readdir(dir)
  assert.deepEqual(files, [`${paper.paperId}.json`])

  const second = await store.put(paper)
  assert.deepEqual(second, { created: false })

  const reopened = new PaperStore({ dir })
  assert.deepEqual(await reopened.get(paper.paperId), paper)
})

test('returns undefined for an unknown paper', async t => {
  const store = new PaperStore({ dir: await tempDir(t) })
  assert.equal(await store.get('p_ffffffffffffffff'), undefined)
})

test('rejects malformed ids before touching the filesystem', async t => {
  const store = new PaperStore({ dir: await tempDir(t) })
  await assert.rejects(() => store.get('../escape'), /paperId/)
  await assert.rejects(() => store.put({ ...samplePaper(), paperId: 'not-an-id' }), /paperId/)
})

test('rejects invalid records and reports corrupt stored JSON', async t => {
  const dir = await tempDir(t)
  const store = new PaperStore({ dir })
  const invalid = samplePaper()
  delete invalid.chunks
  await assert.rejects(() => store.put(invalid), /论文记录/)

  const paper = samplePaper('aaaaaaaaaaaaaaaa')
  await writeFile(path.join(dir, `${paper.paperId}.json`), '{ not json', 'utf8')
  await assert.rejects(() => store.get(paper.paperId), /损坏|解析/)
})

test('does not overwrite an existing content-addressed record', async t => {
  const dir = await tempDir(t)
  const store = new PaperStore({ dir })
  const paper = samplePaper()
  await store.put(paper)
  const changed = { ...paper, title: 'A different title' }
  const result = await store.put(changed)
  assert.deepEqual(result, { created: false })
  assert.equal((await store.get(paper.paperId)).title, paper.title)
})
