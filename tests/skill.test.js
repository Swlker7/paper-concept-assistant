import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseSkillDocument } from '../lib/skill.js'

test('parses skill frontmatter and removes it from the body', () => {
  const raw = [
    '---',
    'name: paper-concept-explainer',
    'description: Explain concepts in a paper. 用于解释论文概念。',
    'whenToUse: 用户提供了论文并询问概念时。',
    '---',
    '',
    '# Body',
    '',
    'Use paper_locate first.',
    '',
  ].join('\n')
  const skill = parseSkillDocument(raw)
  assert.equal(skill.name, 'paper-concept-explainer')
  assert.match(skill.description, /Explain concepts/)
  assert.equal(skill.whenToUse, '用户提供了论文并询问概念时。')
  assert.equal(skill.content, '# Body\n\nUse paper_locate first.')
})

test('handles CRLF input', () => {
  const raw = '---\r\nname: test-skill\r\ndescription: A test skill.\r\n---\r\nbody\r\n'
  const skill = parseSkillDocument(raw)
  assert.equal(skill.name, 'test-skill')
  assert.equal(skill.content, 'body')
})

test('rejects missing or invalid frontmatter', () => {
  assert.throws(() => parseSkillDocument('# Just a body'), /frontmatter/)
  assert.throws(() => parseSkillDocument('---\nname: Bad_Name\ndescription: x\n---\nbody'), /name/)
  assert.throws(() => parseSkillDocument('---\nname: ok-name\n---\nbody'), /description/)
  assert.throws(() => parseSkillDocument('---\ndescription: x\n---\nbody'), /name/)
  assert.throws(() => parseSkillDocument('---\nname: ok-name\ndescription:   \n---\nbody'), /description/)
})

test('the shipped skill document is valid', async () => {
  const path = fileURLToPath(new URL('../skills/paper-concept-explainer/SKILL.md', import.meta.url))
  const skill = parseSkillDocument(await readFile(path, 'utf8'))
  assert.equal(skill.name, 'paper-concept-explainer')
  assert.match(skill.description, /paper/i)
  assert.ok(skill.content.includes('paper_locate'))
  assert.ok(skill.content.includes('Paper Evidence'))
  assert.ok(!skill.content.startsWith('---'))
})
