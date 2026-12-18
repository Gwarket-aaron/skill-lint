import { relative } from 'node:path';

function makeColors(enabled) {
  if (!enabled) {
    const id = (s) => String(s);
    return { bold: id, dim: id, red: id, yellow: id, cyan: id, green: id, gray: id };
  }
  const wrap = (code) => (s) => `\x1b[${code}m${s}\x1b[0m`;
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    yellow: wrap('33'),
    cyan: wrap('36'),
    green: wrap('32'),
    gray: wrap('90'),
  };
}

function displayPath(filePath, cwd) {
  const rel = relative(cwd, filePath);
  if (!rel || rel.startsWith('..')) return filePath.replace(/\\/g, '/');
  return rel.replace(/\\/g, '/');
}

function colorScore(score, grade, c) {
  const label = `${score}/100 (${grade})`;
  if (score >= 90) return c.green(label);
  if (score >= 70) return c.yellow(label);
  return c.red(label);
}

export function formatText(report, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const useColor = options.color ?? false;
  const c = makeColors(useColor);
  const lines = [];

  lines.push(c.bold('skill-lint') + c.dim(`  scanned ${report.summary.fileCount} file(s)`));
  lines.push('');

  if (report.files.length === 0) {
    lines.push(c.yellow('No supported skill or agent instruction files found.'));
    lines.push(c.dim('Looked for: SKILL.md, AGENTS.md, CLAUDE.md, GEMINI.md, .cursorrules, .cursor/rules/*.mdc, .windsurfrules, .github/copilot-instructions.md'));
    return lines.join('\n');
  }

  for (const file of report.files) {
    const rel = displayPath(file.path, cwd);
    const meta = `[${file.kind}] ~${file.tokens} tok`;
    lines.push(`${c.bold(rel)}  ${colorScore(file.score, file.grade, c)}  ${c.dim(meta)}`);

    if (file.findings.length === 0) {
      lines.push(`  ${c.green('OK')}  No issues found.`);
    } else {
      for (const f of file.findings) {
        const sev =
          f.severity === 'error'
            ? c.red('ERROR')
            : f.severity === 'warn'
              ? c.yellow('WARN ')
              : c.cyan('INFO ');
        const loc = c.dim(`L${f.line}`);
        lines.push(`  ${sev} ${c.bold(f.rule)} ${loc}  ${f.message} ${c.dim(`(-${f.penalty})`)}`);
        if (f.hint) {
          lines.push(`        ${c.dim('fix:')} ${f.hint}`);
        }
      }
    }
    lines.push('');
  }

  const s = report.summary;
  lines.push(c.bold('Summary'));
  lines.push(`  Average score : ${colorScore(s.averageScore, s.averageGrade, c)} (lowest: ${s.minScore}/100)`);
  lines.push(`  Total tokens  : ~${s.totalTokens} (frontmatter descriptions: ~${s.totalDescriptionTokens}/turn)`);
  lines.push(`  Findings      : ${s.errors} error(s), ${s.warnings} warning(s), ${s.infos} info`);
  if (s.budget !== null) {
    const status = s.budgetExceeded ? c.red('EXCEEDED') : c.green('OK');
    lines.push(`  Token budget  : ~${s.totalTokens} / ${s.budget} (${status})`);
  }

  return lines.join('\n');
}

export function formatJson(report, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const payload = {
    version: report.version,
    target: report.target,
    summary: report.summary,
    files: report.files.map((f) => ({
      path: displayPath(f.path, cwd),
      absolutePath: f.path,
      kind: f.kind,
      name: f.name || null,
      score: f.score,
      grade: f.grade,
      tokens: f.tokens,
      descriptionTokens: f.descriptionTokens,
      lineCount: f.lineCount,
      compatibility: f.compatibility,
      findings: f.findings,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function formatMarkdown(report, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const s = report.summary;
  const lines = [];

  lines.push('# skill-lint Report');
  lines.push('');
  lines.push(`- **Files scanned**: ${s.fileCount}`);
  lines.push(`- **Average score**: ${s.averageScore}/100 (${s.averageGrade}) (lowest: ${s.minScore}/100)`);
  lines.push(`- **Estimated tokens**: ~${s.totalTokens} (descriptions: ~${s.totalDescriptionTokens}/turn)`);
  lines.push(`- **Findings**: ${s.errors} error(s), ${s.warnings} warning(s), ${s.infos} info`);
  if (s.budget !== null) {
    lines.push(`- **Token budget**: ~${s.totalTokens} / ${s.budget} (${s.budgetExceeded ? 'EXCEEDED' : 'OK'})`);
  }
  lines.push('');

  if (report.files.length === 0) {
    lines.push('_No supported skill or agent instruction files found._');
    return lines.join('\n');
  }

  lines.push('## Files');
  lines.push('');
  lines.push('| File | Kind | Tokens | Score | Grade | Errors | Warnings |');
  lines.push('| :--- | :--- | ---: | ---: | :---: | ---: | ---: |');
  for (const f of report.files) {
    const rel = displayPath(f.path, cwd);
    const errs = f.findings.filter((x) => x.severity === 'error').length;
    const warns = f.findings.filter((x) => x.severity === 'warn').length;
    lines.push(`| \`${rel}\` | \`${f.kind}\` | ${f.tokens} | ${f.score}/100 | ${f.grade} | ${errs} | ${warns} |`);
  }
  lines.push('');

  const withFindings = report.files.filter((f) => f.findings.length > 0);
  if (withFindings.length > 0) {
    lines.push('## Findings');
    lines.push('');
    for (const f of withFindings) {
      lines.push(`### \`${displayPath(f.path, cwd)}\``);
      lines.push('');
      for (const item of f.findings) {
        lines.push(`- **[${item.severity.toUpperCase()}] \`${item.rule}\` (L${item.line}, -${item.penalty})**: ${item.message} — _${item.hint}_`);
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}
