import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const rootUrl = new URL('../', import.meta.url)
const read = path => readFile(new URL(path, rootUrl), 'utf8')

test('package manifest declares a host-only DSH bundle', async () => {
  const pkg = JSON.parse(await read('package.json'))
  assert.equal(pkg.name, '@local/paper-concept-assistant')
  assert.equal(pkg.private, true)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.client, undefined)
  assert.match(pkg.engines.dsh, /\^0\.3\.0-rc\.2/)
  assert.equal(pkg.dependencies, undefined)
  for (const entry of [
    'index.js', 'lib', 'scripts', 'skills', 'locale', 'icon.svg',
    'README.md', 'docs', 'cordis.patch.yml',
  ]) {
    assert.ok(pkg.files.includes(entry), `files should include ${entry}`)
  }
})

test('locales define distinct English and Chinese plugin metadata', async () => {
  const en = JSON.parse(await read('locale/en.json'))
  const zh = JSON.parse(await read('locale/zh.json'))
  assert.ok(en.meta.title.length > 3)
  assert.ok(en.meta.description.length > 40)
  assert.ok(zh.meta.title.length > 3)
  assert.ok(zh.meta.description.length > 40)
  assert.notEqual(en.meta.title, zh.meta.title)
  assert.equal(en.meta.detail, undefined)
  assert.equal(zh.meta.detail, undefined)
  assert.match(en.meta.description, /paper/i)
  assert.match(zh.meta.description, /论文/)
})

test('the icon is a small self-contained SVG', async () => {
  const iconUrl = new URL('icon.svg', rootUrl)
  const info = await stat(iconUrl)
  assert.ok(info.size > 200 && info.size < 256 * 1024)
  const svg = await readFile(iconUrl, 'utf8')
  assert.match(svg, /^<svg\b/)
  assert.match(svg, /viewBox="0 0 \d+ \d+"/)
  assert.ok(!/<script\b/i.test(svg))
  assert.ok(!/<foreignObject\b/i.test(svg))
  assert.ok(!/(?:href|src)="https?:/i.test(svg))
})

test('the patch inserts the plugin and the README documents the delivered limits', async () => {
  const patch = await read('cordis.patch.yml')
  assert.match(patch, /- insert:/)
  assert.match(patch, /id:\s*paper-concept-assistant/)
  assert.match(patch, /name:\s*'@local\/paper-concept-assistant'/)

  const readme = await read('README.md')
  assert.match(readme, /paper_ingest/)
  assert.match(readme, /OCR/)
  assert.match(readme, /Python/i)
  assert.match(readme, /pypdf/)
  assert.match(readme, /node --test/)
  assert.match(readme, /Plugin/)
})

test('all relative ESM imports in shipped JavaScript resolve to files in the package', async () => {
  const files = [
    'index.js',
    'lib/chunk.js', 'lib/config.js', 'lib/dsh-fs.js', 'lib/errors.js', 'lib/ids.js',
    'lib/ingest.js', 'lib/locate.js', 'lib/normalize.js', 'lib/pdf.js', 'lib/read.js',
    'lib/skill.js', 'lib/store.js', 'lib/tools.js', 'lib/verify.js',
  ]
  for (const file of files) {
    const source = await read(file)
    const specifiers = [...source.matchAll(/(?:from|import)\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map(match => match[1])
    for (const specifier of specifiers) {
      const target = new URL(specifier, new URL(file, rootUrl))
      const targetInfo = await stat(target).catch(() => null)
      assert.ok(targetInfo !== null && targetInfo.isFile(), `${file} imports missing ${specifier}`)
    }
    // Only Node built-ins or package-relative modules are allowed: no npm dependencies.
    for (const match of source.matchAll(/(?:from|import)\s*['"]([^.'"][^'"]*)['"]/g)) {
      assert.match(match[1], /^node:/, `${file} must not import a package: ${match[1]}`)
    }
  }
})
