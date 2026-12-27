import { readFileSync } from 'node:fs'
import { PaperError } from './errors.js'

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function parseFrontmatterBlock(block) {
  const metadata = {}
  for (const rawLine of block.split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const key = line.slice(0, colon).trim()
    let value = line.slice(colon + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    metadata[key] = value
  }
  return metadata
}

/**
 * Parse a Markdown skill file with a simple YAML-like frontmatter.
 * Only the fields needed for runtime registration are read.
 *
 * @param {string} raw
 * @returns {{ name: string, description: string, whenToUse?: string, content: string }}
 */
export function parseSkillDocument(raw) {
  if (typeof raw !== 'string') throw new PaperError('Skill 文件必须是文本。', 'invalid-skill')
  const match = FRONTMATTER.exec(raw)
  if (match === null) throw new PaperError('Skill 文件缺少 YAML frontmatter。', 'invalid-skill')
  const metadata = parseFrontmatterBlock(match[1])
  const name = metadata.name?.trim()
  if (!name || !SKILL_NAME.test(name)) {
    throw new PaperError('Skill 的 name 无效；需要 kebab-case 名称。', 'invalid-skill')
  }
  const description = metadata.description?.trim()
  if (!description) throw new PaperError('Skill 缺少 description。', 'invalid-skill')
  const whenToUse = (metadata.whenToUse ?? metadata.when_to_use)?.trim()
  const document = {
    name,
    description,
    content: raw.slice(match[0].length).trim(),
  }
  if (whenToUse) document.whenToUse = whenToUse
  return document
}

/**
 * Read and parse a skill Markdown file from the plugin package.
 * @param {string} filePath
 */
export function loadSkillDocument(filePath) {
  let raw
  try {
    raw = readFileSync(filePath, 'utf8')
  } catch (error) {
    throw new PaperError(`无法读取 Skill 文件：${filePath}`, 'skill-unreadable', { cause: error })
  }
  return parseSkillDocument(raw)
}
