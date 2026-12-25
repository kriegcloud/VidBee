import { lstat, readFile } from 'node:fs/promises'
import path from 'node:path'
import { isTranscriptSkillSidebarEnabled } from '../../shared/ai-prompts'
import type { AiPrompt } from '../../shared/ai-types'
import { MAX_SKILL_UPLOAD_BYTES } from '../../shared/skill-install'
import { agentSkillsInputSchema } from './agent-ai-schema'
import {
  inspectGitHubSkills,
  readGitHubSkill,
  readSkillUpload,
  type SkillFile
} from './agent-skill-install'
import { aiStore } from './ai-store'

/** The facts about a skill that the settings page shows, without its text. */
function skillSummary(skill: AiPrompt) {
  return {
    name: skill.name,
    description: skill.description,
    builtIn: skill.isPreset,
    autoRun: skill.autoRun,
    showInSidebar: isTranscriptSkillSidebarEnabled(skill),
    ...(skill.skillError ? { error: skill.skillError } : {})
  }
}

/** Require a field that only some actions need, and name the action that supplies it. */
function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message)
  }
  return value
}

/** Read a chosen skill file with the limits of the window. A link is not followed. */
async function localSkillFiles(file: string): Promise<SkillFile[]> {
  if (!path.isAbsolute(file) || file.includes('\0')) {
    throw new Error('path must be an absolute path to a .md or .zip file.')
  }
  if (!/\.(?:md|zip)$/i.test(file)) {
    throw new Error('Choose a SKILL.md document or a ZIP containing one skill.')
  }
  const stats = await lstat(file).catch(() => null)
  if (!stats?.isFile()) {
    throw new Error('No regular file at this path. A folder or a link cannot be installed.')
  }
  if (stats.size > MAX_SKILL_UPLOAD_BYTES) {
    throw new Error('Skill uploads must fit within 10 MB')
  }
  return readSkillUpload(path.basename(file), await readFile(file))
}

/** Install read files and report what a person should see: name, description and every file. */
function install(files: SkillFile[], signal: AbortSignal) {
  signal.throwIfAborted()
  const skill = aiStore.installSkill(files)
  return {
    installed: {
      ...skillSummary(skill),
      folder: aiStore.getSkillDirectory(skill.name),
      files: files.map((file) => ({
        path: file.path,
        bytes: file.data.length,
        executable: file.executable ?? false
      }))
    }
  }
}

/** Change a preference of an installed skill and return the skill as it is now. */
function setPreference(
  name: string | undefined,
  enabled: boolean | undefined,
  change: (name: string, enabled: boolean) => unknown
) {
  const skill = installedSkill(name)
  change(skill.name, required(enabled, 'enabled is required: true or false.'))
  return { skill: skillSummary(installedSkill(skill.name)) }
}

/** Find an installed skill by its name. */
function installedSkill(name: string | undefined): AiPrompt {
  const skill = aiStore.getSnapshot().prompts.find((prompt) => prompt.name === name)
  return required(skill, 'Unknown skill. Take a name from action=list.')
}

/** The skill library for agents, through the same store and readers as the settings page. */
export async function manageAgentSkills(
  raw: unknown,
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  const input = agentSkillsInputSchema.parse(raw)
  switch (input.action) {
    case 'list':
      return { skills: aiStore.getSnapshot().prompts.map(skillSummary) }
    case 'install_file':
      return install(
        await localSkillFiles(required(input.path, 'path of a .md or .zip file is required.')),
        signal
      )
    case 'find_github':
      return {
        ...(await inspectGitHubSkills(required(input.url, 'url of a GitHub page is required.')))
      }
    case 'install_github': {
      const missing = 'repository, revision and path are required. Take them from find_github.'
      return install(
        await readGitHubSkill({
          repository: required(input.repository, missing),
          revision: required(input.revision, missing),
          path: required(input.path, missing)
        }),
        signal
      )
    }
    case 'customize': {
      const source = installedSkill(input.name)
      const copy = aiStore.customizeSkill(source.name)
      return {
        source: source.name,
        copy: { ...skillSummary(copy), folder: aiStore.getSkillDirectory(copy.name) }
      }
    }
    case 'set_auto_run':
      return setPreference(input.name, input.enabled, (name, enabled) =>
        aiStore.setSkillAutoRun(name, enabled)
      )
    case 'set_sidebar':
      return setPreference(input.name, input.enabled, (name, enabled) =>
        aiStore.setSkillTranscriptVisibility(name, enabled)
      )
    case 'folder': {
      if (input.name && installedSkill(input.name).isPreset) {
        throw new Error('Built-in skills are read-only. Make a personal copy with customize first.')
      }
      return { folder: aiStore.getSkillDirectory(input.name) }
    }
    default:
      throw new Error('Unknown skill action')
  }
}
