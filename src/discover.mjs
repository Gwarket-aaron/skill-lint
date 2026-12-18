import { readdir, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';

export const DEFAULT_IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  'coverage',
  '.cache',
  '.turbo',
  'target',
  'vendor',
]);

const EXACT_FILENAMES = new Map([
  ['SKILL.md', 'skill'],
  ['AGENTS.md', 'agents'],
  ['CLAUDE.md', 'claude'],
  ['GEMINI.md', 'gemini'],
  ['.cursorrules', 'cursorrules'],
  ['.windsurfrules', 'windsurfrules'],
  ['copilot-instructions.md', 'copilot'],
]);

/**
 * Classify a file path into a supported agent instruction/skill kind, or null.
 * @param {string} filePath
 * @returns {string|null}
 */
export function classifyFile(filePath) {
  const name = basename(filePath);
  if (EXACT_FILENAMES.has(name)) {
    const kind = EXACT_FILENAMES.get(name);
    if (kind === 'copilot') {
      const normalized = filePath.replace(/\\/g, '/');
      return normalized.endsWith('/.github/copilot-instructions.md') ||
        normalized === '.github/copilot-instructions.md'
        ? 'copilot'
        : null;
    }
    return kind;
  }

  if (extname(name).toLowerCase() === '.mdc') {
    const normalized = filePath.replace(/\\/g, '/');
    if (normalized.includes('/.cursor/rules/') || normalized.startsWith('.cursor/rules/')) {
      return 'cursor-mdc';
    }
  }

  return null;
}

/**
 * Discover all supported skill and agent instruction files under targetPath.
 * @param {string} targetPath
 * @param {{ ignore?: string[] }} [options]
 * @returns {Promise<Array<{ path: string, kind: string }>>}
 */
export async function discoverFiles(targetPath, options = {}) {
  const absTarget = resolve(targetPath);
  const info = await stat(absTarget);

  if (info.isFile()) {
    const kind = classifyFile(absTarget) ?? 'skill';
    return [{ path: absTarget, kind }];
  }

  const ignoreSet = new Set([...DEFAULT_IGNORE_DIRS, ...(options.ignore ?? [])]);
  const results = [];

  async function walk(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (ignoreSet.has(entry.name)) continue;
        await walk(join(dir, entry.name));
      } else if (entry.isFile()) {
        const fullPath = join(dir, entry.name);
        const kind = classifyFile(fullPath);
        if (kind) {
          results.push({ path: fullPath, kind });
        }
      }
    }
  }

  await walk(absTarget);
  results.sort((a, b) => a.path.localeCompare(b.path));
  return results;
}
