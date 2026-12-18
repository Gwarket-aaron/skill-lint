import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { discoverFiles } from './discover.mjs';
import { parseDocument } from './parser.mjs';
import { computeCompatibility, lintCrossFile, lintDocument } from './rules.mjs';
import { scoreFindings, summarizeResults } from './scorer.mjs';

export const VERSION = '1.0.0';

/**
 * Lint a list of `{ path, kind }` entries and return a structured report.
 */
export async function lintFiles(fileEntries, options = {}) {
  const entries = [];

  for (const item of fileEntries) {
    const content = await readFile(item.path, 'utf8');
    const doc = parseDocument(item.path, item.kind, content);
    const findings = await lintDocument(doc, options);
    entries.push({ doc, findings });
  }

  lintCrossFile(entries);

  const files = entries.map(({ doc, findings }) => {
    const { score, grade } = scoreFindings(findings);
    const compatibility = computeCompatibility(doc, findings);
    return {
      path: doc.path,
      kind: doc.kind,
      name: doc.name,
      tokens: doc.tokens,
      descriptionTokens: doc.descriptionTokens,
      lineCount: doc.lineCount,
      score,
      grade,
      compatibility,
      findings,
    };
  });

  const summary = summarizeResults(files, options);
  return {
    version: VERSION,
    target: options.target ?? '.',
    files,
    summary,
  };
}

/**
 * Discover and lint all supported skill/instruction files under `targetPath`.
 */
export async function lintPath(targetPath = '.', options = {}) {
  const absTarget = resolve(targetPath);
  const discovered = await discoverFiles(absTarget, options);
  return lintFiles(discovered, { ...options, target: absTarget });
}

export { discoverFiles, parseDocument, scoreFindings, summarizeResults };
export { formatText, formatJson, formatMarkdown } from './formatter.mjs';
