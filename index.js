import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { resolveConfig, resolveStoreDir } from './lib/config.js'
import { createIngestor } from './lib/ingest.js'
import { loadSkillDocument } from './lib/skill.js'
import { PaperStore } from './lib/store.js'
import { createToolDefinitions } from './lib/tools.js'

/** Tool registry required to expose the plugin's model-facing tools. */
export const inject = ['tools']

const SKILL_PATH = fileURLToPath(new URL('./skills/paper-concept-explainer/SKILL.md', import.meta.url))

/**
 * Register the Paper Concept Assistant tools and runtime skill.
 * All state is held in the plugin-owned store; conversations stay in DSH's session.
 *
 * @param {object} ctx Cordis plugin context
 * @param {object} [rawConfig]
 */
export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const store = new PaperStore({
    dir: resolveStoreDir({
      storeDir: config.storeDir,
      env: process.env,
      home: os.homedir(),
    }),
  })
  const ingestor = createIngestor({ store, config })

  for (const tool of createToolDefinitions({ ctx, store, ingestor, config })) {
    ctx.tools.register(tool)
  }

  const skills = typeof ctx.get === 'function' ? ctx.get('skills') : ctx.skills
  if (skills && typeof skills.register === 'function') {
    try {
      const document = loadSkillDocument(SKILL_PATH)
      skills.register({
        ...document,
        invocation: { modelInvocable: true, userInvocable: true },
        source: 'runtime',
      })
    } catch (error) {
      ctx.logger?.warn?.(`paper-concept-assistant: unable to register skill: ${error?.message ?? String(error)}`)
    }
  } else {
    ctx.logger?.warn?.('paper-concept-assistant: skills service is unavailable; tools are registered without the skill.')
  }
}
