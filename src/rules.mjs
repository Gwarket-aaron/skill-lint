import { access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const RULES_META = {
  SL001: { severity: 'error', penalty: 20, title: 'Missing or malformed YAML frontmatter' },
  SL002: { severity: 'error', penalty: 15, title: 'Missing or invalid required frontmatter fields' },
  SL003: { severity: 'warn', penalty: 5, title: 'Weak or overly vague skill description' },
  SL010: { severity: 'warn', penalty: 10, errorPenalty: 20, title: 'File token count exceeds budget' },
  SL011: { severity: 'warn', penalty: 6, title: 'Oversized section without progressive disclosure' },
  SL012: { severity: 'info', penalty: 3, title: 'Duplicate instruction line detected' },
  SL013: { severity: 'warn', penalty: 8, title: 'Frontmatter description token bloat' },
  SL020: { severity: 'error', penalty: 12, title: 'Broken relative Markdown link' },
  SL021: { severity: 'warn', penalty: 6, title: 'Hardcoded machine-specific absolute path' },
  SL022: { severity: 'warn', penalty: 5, title: 'Unclosed fenced code block' },
  SL030: { severity: 'warn', penalty: 8, title: 'Duplicate skill name across files' },
  SL031: { severity: 'warn', penalty: 7, title: 'High trigger-keyword overlap between skills' },
  SL040: { severity: 'error', penalty: 15, title: 'Dangerous wildcard command pattern' },
  SL041: { severity: 'info', penalty: 2, title: 'Possible hardcoded secret or token' },
};

const KEBAB_CASE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VAGUE_DESC_RE = /^(a\s+)?(useful|helpful|simple|great|good|general|misc)\s+(skill|tool|helper|agent|prompt)\.?$/i;
const TRIGGER_HINT_RE = /\b(use when|when\s+\w+|activate|trigger|for\s+\w+ing|helps?\s+\w+|run\s+when|designed\s+for|used\s+to)\b|(?:使用於|用於|當使用者|適合在|用於處理|用來)/i;
const EXTERNAL_LINK_RE = /^(https?:|mailto:|tel:|file:|data:|sidecar:|conversation:|#)/i;
const ABS_PATH_RE = /(?:\/Users\/([A-Za-z0-9._-]+)\/|\/home\/([A-Za-z0-9._-]+)\/|[A-Za-z]:[\\/]Users[\\/]([A-Za-z0-9._-]+)[\\/])/;
const PLACEHOLDER_USERS = new Set([
  'alice', 'bob', 'user', 'username', 'your-name', 'yourname', 'you', 'example', 'dev', 'name',
]);

const DANGEROUS_PATTERNS = [
  { re: /\brm\s+-rf\s+\/(?:\s|$|\*)/, label: 'rm -rf /' },
  { re: /command\(\s*\*\s*\)/, label: 'command(*)' },
  { re: /read_file\(\s*\/\s*\)/, label: 'read_file(/)' },
  { re: /write_file\(\s*\*\s*\)/, label: 'write_file(*)' },
  { re: /\bchmod\s+-R\s+777\b/, label: 'chmod -R 777' },
];
const NEGATION_RE = /\b(never|do not|don't|avoid|forbidden|must not|prohibit|disallow)\b|(?:禁止|切勿|不要|嚴禁|避免)/i;

const SECRET_PATTERNS = [
  { re: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/, label: 'sk-...' },
  { re: /\bghp_[A-Za-z0-9]{20,}\b/, label: 'ghp_...' },
  { re: /\bAIza[0-9A-Za-z\-_]{20,}\b/, label: 'AIza...' },
  { re: /\bAKIA[0-9A-Z]{16}\b/, label: 'AKIA...' },
];

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'when', 'your', 'you',
  'are', 'use', 'used', 'using', 'into', 'about', 'can', 'will', 'all', 'any',
  'not', 'but', 'have', 'has', 'had', 'should', 'would', 'could', 'also', 'such',
  'skill', 'agent', 'file', 'files', 'tool', 'tools', 'task', 'tasks', 'user',
  'users', 'help', 'helps', 'make', 'create', 'run', 'work', 'based', 'over',
]);

async function fileExists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Evaluate compatibility across major agent ecosystems.
 */
export function computeCompatibility(doc, findings) {
  const hasFmError = findings.some((f) => f.rule === 'SL001' || f.rule === 'SL002');
  const k = doc.kind;

  if (k === 'skill') {
    const ok = !hasFmError && Boolean(doc.name && doc.description);
    return {
      'Claude Code': ok,
      Cursor: ok,
      Antigravity: ok,
      Codex: ok,
      'GitHub Copilot': false,
    };
  }
  if (k === 'agents') {
    return {
      'Claude Code': true,
      Cursor: true,
      Antigravity: true,
      Codex: true,
      'GitHub Copilot': true,
    };
  }
  if (k === 'claude') {
    return {
      'Claude Code': true,
      Cursor: false,
      Antigravity: false,
      Codex: false,
      'GitHub Copilot': false,
    };
  }
  if (k === 'gemini') {
    return {
      'Claude Code': false,
      Cursor: false,
      Antigravity: true,
      Codex: false,
      'GitHub Copilot': false,
    };
  }
  if (k === 'cursorrules' || k === 'cursor-mdc') {
    return {
      'Claude Code': false,
      Cursor: !hasFmError,
      Antigravity: false,
      Codex: false,
      'GitHub Copilot': false,
    };
  }
  if (k === 'copilot') {
    return {
      'Claude Code': false,
      Cursor: false,
      Antigravity: false,
      Codex: false,
      'GitHub Copilot': true,
    };
  }
  return {
    'Claude Code': false,
    Cursor: false,
    Antigravity: false,
    Codex: false,
    'GitHub Copilot': false,
  };
}

/**
 * Run all single-file lint rules against a parsed document.
 */
export async function lintDocument(doc, options = {}) {
  const maxFileTokens = options.maxFileTokens ?? 2500;
  const maxFileErrorTokens = options.maxFileErrorTokens ?? Math.max(6000, maxFileTokens * 2);
  const findings = [];
  const baseDir = dirname(doc.path);

  const push = (rule, severity, penalty, line, message, hint) => {
    findings.push({ rule, severity, penalty, line, message, hint });
  };

  // SL001 & SL002 & SL003: Frontmatter checks
  const requiresFm = doc.kind === 'skill' || doc.kind === 'cursor-mdc';
  if (requiresFm) {
    if (!doc.frontmatter.hasFrontmatter) {
      push(
        'SL001',
        'error',
        RULES_META.SL001.penalty,
        1,
        'Missing YAML frontmatter block (`--- ... ---`).',
        'Add YAML frontmatter at line 1 with `name` and `description`.'
      );
    } else if (doc.frontmatter.malformed) {
      push(
        'SL001',
        'error',
        RULES_META.SL001.penalty,
        1,
        'Malformed or unclosed YAML frontmatter block.',
        'Ensure frontmatter starts and ends with `---` and uses valid `key: value` pairs.'
      );
    } else if (doc.kind === 'skill') {
      const missing = [];
      if (!doc.name) missing.push('name');
      if (!doc.description) missing.push('description');
      if (missing.length > 0) {
        push(
          'SL002',
          'error',
          RULES_META.SL002.penalty,
          2,
          `Missing required frontmatter field(s): ${missing.join(', ')}.`,
          'Add both `name` (kebab-case) and `description` (with trigger intent).'
        );
      } else if (!KEBAB_CASE_RE.test(doc.name)) {
        push(
          'SL002',
          'error',
          RULES_META.SL002.penalty,
          2,
          `Skill name "${doc.name}" is not valid kebab-case.`,
          'Use lowercase letters, digits, and hyphens only (e.g. `my-skill`).'
        );
      }

      if (doc.description) {
        if (doc.description.length < 25 || VAGUE_DESC_RE.test(doc.description)) {
          push(
            'SL003',
            'warn',
            RULES_META.SL003.penalty,
            3,
            `Description is too short or vague (${doc.description.length} chars).`,
            'State specifically what the skill does and when an agent should trigger it (e.g. "Use when...").'
          );
        } else if (!TRIGGER_HINT_RE.test(doc.description)) {
          push(
            'SL003',
            'warn',
            RULES_META.SL003.penalty,
            3,
            'Description lacks an explicit trigger phrase.',
            'Include when to activate this skill (e.g. "Use when the user asks to...").'
          );
        }
      }
    }
  } else if (doc.frontmatter.hasFrontmatter && doc.frontmatter.malformed) {
    push(
      'SL001',
      'error',
      RULES_META.SL001.penalty,
      1,
      'Malformed or unclosed YAML frontmatter block.',
      'Close the frontmatter block with `---` and fix invalid `key: value` lines.'
    );
  }

  // SL010: File token count budget
  if (doc.tokens > maxFileErrorTokens) {
    push(
      'SL010',
      'error',
      RULES_META.SL010.errorPenalty,
      1,
      `Estimated ${doc.tokens} tokens exceeds critical limit (${maxFileErrorTokens}).`,
      'Split detailed docs into `references/` files and keep only core workflow instructions here.'
    );
  } else if (doc.tokens > maxFileTokens) {
    push(
      'SL010',
      'warn',
      RULES_META.SL010.penalty,
      1,
      `Estimated ${doc.tokens} tokens exceeds recommended limit (${maxFileTokens}).`,
      'Trim verbose examples or move reference tables into `references/*.md` for progressive disclosure.'
    );
  }

  // SL011: Oversized section
  for (const sec of doc.sections) {
    if (sec.tokens > 600 && !/references\/|docs\//i.test(sec.text)) {
      push(
        'SL011',
        'warn',
        RULES_META.SL011.penalty,
        sec.line,
        `Section "${sec.heading}" is ~${sec.tokens} tokens without sub-links.`,
        'Break into smaller subsections or offload deep details to `references/`.'
      );
    }
  }

  // SL012: Duplicate instruction lines
  const seenLines = new Map();
  let dupCount = 0;
  let firstDupLine = null;
  for (let i = 0; i < doc.bodyLines.length; i++) {
    if (doc.inCodeMask[i]) continue;
    const cleaned = doc.bodyLines[i]
      .trim()
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(/\s+/g, ' ')
      .toLowerCase();
    if (cleaned.length < 30 || cleaned.startsWith('|') || cleaned.startsWith('#')) continue;
    const lineNo = doc.frontmatter.bodyStartLine + i;
    if (seenLines.has(cleaned)) {
      dupCount++;
      if (firstDupLine === null) firstDupLine = lineNo;
    } else {
      seenLines.set(cleaned, lineNo);
    }
  }
  if (dupCount > 0) {
    push(
      'SL012',
      'info',
      RULES_META.SL012.penalty,
      firstDupLine,
      `Found ${dupCount} duplicate instruction line(s) wasting context tokens.`,
      'Deduplicate repeated rules into a single canonical bullet.'
    );
  }

  // SL013: Frontmatter description bloat
  if (doc.descriptionTokens > 120) {
    push(
      'SL013',
      'warn',
      RULES_META.SL013.penalty,
      2,
      `Frontmatter description is ~${doc.descriptionTokens} tokens (recommended <= 120).`,
      'Skill descriptions are injected into every turn; keep it concise and move details to the body.'
    );
  }

  // SL020: Broken relative Markdown links
  for (const link of doc.links) {
    const rawTarget = link.target;
    if (!rawTarget || EXTERNAL_LINK_RE.test(rawTarget)) continue;
    if (/[<>{}$]/.test(rawTarget)) continue;
    const pathOnly = rawTarget.split('#')[0].split('?')[0];
    if (!pathOnly) continue;
    const decoded = decodeURIComponent(pathOnly);
    const resolvedPath = resolve(baseDir, decoded);
    if (!(await fileExists(resolvedPath))) {
      push(
        'SL020',
        'error',
        RULES_META.SL020.penalty,
        link.line,
        `Broken relative link: "${rawTarget}" (file not found).`,
        'Create the referenced file or update the relative path.'
      );
    }
  }

  // SL021: Hardcoded machine-specific absolute path
  let absPathReported = false;
  for (let i = 0; i < doc.bodyLines.length; i++) {
    if (doc.inCodeMask[i]) continue;
    const m = doc.bodyLines[i].match(ABS_PATH_RE);
    if (m) {
      const user = (m[1] || m[2] || m[3] || '').toLowerCase();
      if (PLACEHOLDER_USERS.has(user)) continue;
      if (!absPathReported) {
        absPathReported = true;
        push(
          'SL021',
          'warn',
          RULES_META.SL021.penalty,
          doc.frontmatter.bodyStartLine + i,
          `Hardcoded user-specific absolute path detected ("${m[0].trim()}").`,
          'Replace with a relative path, `~/...`, or an environment variable so the skill stays portable.'
        );
      }
    }
  }

  // SL022: Unclosed fenced code block
  if (doc.unclosedCodeBlockLine !== null) {
    push(
      'SL022',
      'warn',
      RULES_META.SL022.penalty,
      doc.unclosedCodeBlockLine,
      'Unclosed fenced code block detected.',
      'Add a matching closing fence (``` or ~~~) to avoid breaking Markdown parsing.'
    );
  }

  // SL040: Dangerous wildcard commands
  let dangerReported = false;
  for (let i = 0; i < doc.bodyLines.length; i++) {
    const line = doc.bodyLines[i];
    if (NEGATION_RE.test(line)) continue;
    for (const pat of DANGEROUS_PATTERNS) {
      if (pat.re.test(line) && !dangerReported) {
        dangerReported = true;
        push(
          'SL040',
          'error',
          RULES_META.SL040.penalty,
          doc.frontmatter.bodyStartLine + i,
          `Dangerous wildcard or destructive pattern: \`${pat.label}\`.`,
          'Scope commands narrowly (e.g. `command(git status)`) or explicitly warn against using wildcards.'
        );
      }
    }
  }

  // SL041: Possible hardcoded secret
  let secretReported = false;
  for (let i = 0; i < doc.bodyLines.length; i++) {
    const line = doc.bodyLines[i];
    for (const pat of SECRET_PATTERNS) {
      if (pat.re.test(line) && !secretReported) {
        secretReported = true;
        push(
          'SL041',
          'info',
          RULES_META.SL041.penalty,
          doc.frontmatter.bodyStartLine + i,
          `Possible hardcoded credential matching \`${pat.label}\`.`,
          'Remove real tokens and reference environment variables instead (e.g. `$API_KEY`).'
        );
      }
    }
  }

  return findings;
}

function tokenizeDescription(text) {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  return new Set(words);
}

/**
 * Run cross-file rules (duplicate skill names & trigger keyword collisions).
 * @param {Array<{ doc: any, findings: any[] }>} entries
 */
export function lintCrossFile(entries) {
  const nameMap = new Map();
  const skillEntries = entries.filter((e) => e.doc.kind === 'skill');

  // SL030: Duplicate skill name
  for (const entry of skillEntries) {
    const name = entry.doc.name;
    if (!name) continue;
    if (nameMap.has(name)) {
      const firstPath = nameMap.get(name);
      entry.findings.push({
        rule: 'SL030',
        severity: 'warn',
        penalty: RULES_META.SL030.penalty,
        line: 2,
        message: `Duplicate skill name "${name}" (also defined in ${firstPath}).`,
        hint: 'Give each skill a unique `name` so agent runtimes do not shadow one another.',
      });
    } else {
      nameMap.set(name, entry.doc.path);
    }
  }

  // SL031: High trigger-keyword overlap (Jaccard >= 0.55 & shared >= 4)
  const tokenSets = skillEntries.map((e) => ({
    entry: e,
    tokens: tokenizeDescription(e.doc.description),
  }));

  for (let i = 0; i < tokenSets.length; i++) {
    for (let j = i + 1; j < tokenSets.length; j++) {
      const a = tokenSets[i];
      const b = tokenSets[j];
      if (a.tokens.size < 4 || b.tokens.size < 4) continue;
      let shared = 0;
      const sharedWords = [];
      for (const t of a.tokens) {
        if (b.tokens.has(t)) {
          shared++;
          if (sharedWords.length < 5) sharedWords.push(t);
        }
      }
      if (shared < 4) continue;
      const union = a.tokens.size + b.tokens.size - shared;
      const jaccard = shared / union;
      if (jaccard >= 0.55) {
        const pct = Math.round(jaccard * 100);
        const labelA = a.entry.doc.name || a.entry.doc.path;
        const labelB = b.entry.doc.name || b.entry.doc.path;
        b.entry.findings.push({
          rule: 'SL031',
          severity: 'warn',
          penalty: RULES_META.SL031.penalty,
          line: 3,
          message: `High trigger overlap (${pct}%) with "${labelA}" (shared: ${sharedWords.join(', ')}).`,
          hint: 'Sharpen each skill description with distinct trigger keywords and explicit exclusions.',
        });
      }
    }
  }
}
