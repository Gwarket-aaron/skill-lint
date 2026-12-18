/**
 * Lightweight, zero-dependency parser for Markdown skill/instruction files.
 */

const CJK_REGEX = /[\u2E80-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF\u3040-\u30FF]/g;
const CODE_PUNCT_REGEX = /[{}()[\]<>:;.,=+\-*/\\|&!?~`"'@#%^$]/g;

/**
 * Estimate LLM token count using a calibrated CJK + Latin/code heuristic.
 * - CJK characters typically average ~1.5 tokens per char in modern BPE tokenizers.
 * - Code punctuation & whitespace-delimited words average ~1 token per 4 chars for Latin text,
 *   with a slight bump for punctuation-heavy code blocks.
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  if (!text) return 0;
  const cjkMatches = text.match(CJK_REGEX);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = text.replace(CJK_REGEX, ' ');
  const punctMatches = nonCjk.match(CODE_PUNCT_REGEX);
  const punctCount = punctMatches ? punctMatches.length : 0;
  const trimmedNonCjk = nonCjk.replace(/\s+/g, ' ').trim();
  const latinChars = Math.max(0, trimmedNonCjk.length - punctCount);
  const latinTokens = latinChars / 4;
  const punctTokens = punctCount / 2.2;
  const cjkTokens = cjkCount * 1.45;
  return Math.max(1, Math.round(latinTokens + punctTokens + cjkTokens));
}

/**
 * Parse a flat/simple YAML frontmatter block without external dependencies.
 * Supports key: value, quoted strings, folded/literal scalars (>, >-, |, |-),
 * inline arrays [a, b], and simple nested indentation (e.g. metadata:).
 * @param {string} content
 * @returns {{
 *   hasFrontmatter: boolean,
 *   malformed: boolean,
 *   data: Record<string, any>,
 *   raw: string,
 *   body: string,
 *   bodyStartLine: number,
 *   endLine: number
 * }}
 */
export function parseFrontmatter(content) {
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  if (lines[0]?.trim() !== '---') {
    return {
      hasFrontmatter: false,
      malformed: false,
      data: {},
      raw: '',
      body: normalized,
      bodyStartLine: 1,
      endLine: 0,
    };
  }

  let closingIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---' || lines[i].trim() === '...') {
      closingIdx = i;
      break;
    }
  }

  if (closingIdx === -1) {
    return {
      hasFrontmatter: true,
      malformed: true,
      data: {},
      raw: lines.slice(1).join('\n'),
      body: '',
      bodyStartLine: lines.length + 1,
      endLine: lines.length,
    };
  }

  const fmLines = lines.slice(1, closingIdx);
  const data = {};
  let malformed = false;
  let currentBlockKey = null;
  let currentBlockLines = [];
  let currentBlockMode = null;

  function flushBlock() {
    if (!currentBlockKey) return;
    if (currentBlockMode === 'folded') {
      data[currentBlockKey] = currentBlockLines.map((l) => l.trim()).join(' ').trim();
    } else if (currentBlockMode === 'literal') {
      data[currentBlockKey] = currentBlockLines.join('\n').trim();
    }
    currentBlockKey = null;
    currentBlockLines = [];
    currentBlockMode = null;
  }

  for (let i = 0; i < fmLines.length; i++) {
    const line = fmLines[i];
    if (currentBlockKey) {
      if (line.startsWith('  ') || line.startsWith('\t') || line.trim() === '') {
        currentBlockLines.push(line.replace(/^( {2}|\t)/, ''));
        continue;
      }
      flushBlock();
    }

    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Ignore nested keys inside objects (e.g. metadata:\n  icon: foo)
    if (line.startsWith('  ') || line.startsWith('\t')) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      malformed = true;
      continue;
    }

    const key = line.slice(0, colonIdx).trim();
    let rawVal = line.slice(colonIdx + 1).trim();

    if (!key) {
      malformed = true;
      continue;
    }

    if (rawVal === '>' || rawVal === '>-') {
      currentBlockKey = key;
      currentBlockMode = 'folded';
      currentBlockLines = [];
    } else if (rawVal === '|' || rawVal === '|-') {
      currentBlockKey = key;
      currentBlockMode = 'literal';
      currentBlockLines = [];
    } else if (rawVal === '') {
      data[key] = {};
    } else if (
      (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'") && rawVal.length >= 2)
    ) {
      data[key] = rawVal.slice(1, -1);
    } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      const inner = rawVal.slice(1, -1).trim();
      data[key] = inner
        ? inner.split(',').map((s) => s.trim().replace(/^["']|["']$/g, ''))
        : [];
    } else if (rawVal === 'true') {
      data[key] = true;
    } else if (rawVal === 'false') {
      data[key] = false;
    } else {
      data[key] = rawVal;
    }
  }
  flushBlock();

  const bodyLines = lines.slice(closingIdx + 1);
  return {
    hasFrontmatter: true,
    malformed,
    data,
    raw: fmLines.join('\n'),
    body: bodyLines.join('\n'),
    bodyStartLine: closingIdx + 2,
    endLine: closingIdx + 1,
  };
}

/**
 * Inspect fenced code blocks and return whether one is left unclosed plus ranges.
 * @param {string[]} lines
 * @param {number} startLine
 * @returns {{ unclosedLine: number|null, inCodeMask: boolean[] }}
 */
export function scanCodeBlocks(lines, startLine = 1) {
  const inCodeMask = new Array(lines.length).fill(false);
  let openFenceChar = null;
  let openFenceLen = 0;
  let openLine = null;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trimStart();
    const match = trimmed.match(/^(`{3,}|~{3,})/);
    if (match) {
      const fence = match[1];
      if (!openFenceChar) {
        openFenceChar = fence[0];
        openFenceLen = fence.length;
        openLine = startLine + i;
        inCodeMask[i] = true;
      } else if (fence[0] === openFenceChar && fence.length >= openFenceLen) {
        inCodeMask[i] = true;
        openFenceChar = null;
        openFenceLen = 0;
        openLine = null;
      } else {
        inCodeMask[i] = true;
      }
    } else if (openFenceChar) {
      inCodeMask[i] = true;
    }
  }

  return { unclosedLine: openLine, inCodeMask };
}

/**
 * Extract Markdown links outside fenced code blocks.
 * @param {string[]} lines
 * @param {boolean[]} inCodeMask
 * @param {number} startLine
 * @returns {Array<{ label: string, target: string, line: number }>}
 */
export function extractLinks(lines, inCodeMask, startLine = 1) {
  const links = [];
  const linkRegex = /!?\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;

  for (let i = 0; i < lines.length; i++) {
    if (inCodeMask[i]) continue;
    // Strip inline code spans before matching links
    const stripped = lines[i].replace(/`[^`]+`/g, '');
    let match;
    while ((match = linkRegex.exec(stripped)) !== null) {
      links.push({
        label: match[1],
        target: match[2],
        line: startLine + i,
      });
    }
  }
  return links;
}

/**
 * Split body into heading-delimited sections for progressive-disclosure analysis.
 * @param {string[]} lines
 * @param {boolean[]} inCodeMask
 * @param {number} startLine
 * @returns {Array<{ heading: string, level: number, line: number, text: string, tokens: number }>}
 */
export function extractSections(lines, inCodeMask, startLine = 1) {
  const sections = [];
  let current = { heading: '(intro)', level: 0, line: startLine, buf: [] };

  for (let i = 0; i < lines.length; i++) {
    if (!inCodeMask[i]) {
      const m = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (m) {
        const text = current.buf.join('\n').trim();
        if (text) {
          sections.push({
            heading: current.heading,
            level: current.level,
            line: current.line,
            text,
            tokens: estimateTokens(text),
          });
        }
        current = {
          heading: m[2].trim(),
          level: m[1].length,
          line: startLine + i,
          buf: [],
        };
        continue;
      }
    }
    current.buf.push(lines[i]);
  }

  const tail = current.buf.join('\n').trim();
  if (tail) {
    sections.push({
      heading: current.heading,
      level: current.level,
      line: current.line,
      text: tail,
      tokens: estimateTokens(tail),
    });
  }

  return sections;
}

/**
 * Parse a full skill/instruction file into a structured AST-like object.
 */
export function parseDocument(filePath, kind, content) {
  const normalized = content.replace(/\r\n/g, '\n');
  const allLines = normalized.split('\n');
  const fm = parseFrontmatter(normalized);
  const bodyLines = fm.body ? fm.body.split('\n') : [];
  const { unclosedLine, inCodeMask } = scanCodeBlocks(bodyLines, fm.bodyStartLine);
  const links = extractLinks(bodyLines, inCodeMask, fm.bodyStartLine);
  const sections = extractSections(bodyLines, inCodeMask, fm.bodyStartLine);

  const totalTokens = estimateTokens(normalized);
  const description = typeof fm.data.description === 'string' ? fm.data.description.trim() : '';
  const descriptionTokens = description ? estimateTokens(description) : 0;

  return {
    path: filePath,
    kind,
    content: normalized,
    lineCount: allLines.length,
    charCount: normalized.length,
    tokens: totalTokens,
    frontmatter: fm,
    bodyLines,
    inCodeMask,
    unclosedCodeBlockLine: unclosedLine,
    links,
    sections,
    name: typeof fm.data.name === 'string' ? fm.data.name.trim() : '',
    description,
    descriptionTokens,
  };
}
