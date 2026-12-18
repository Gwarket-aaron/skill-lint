#!/usr/bin/env node
import { VERSION, formatJson, formatMarkdown, formatText, lintPath } from '../src/index.mjs';

const HELP_TEXT = `skill-lint v${VERSION}
Zero-dependency linter, token budget auditor, and trigger-collision detector
for AI Agent Skills (SKILL.md, AGENTS.md, CLAUDE.md, .cursorrules, .mdc).

Usage:
  skill-lint [targetPath] [options]

Options:
  --format <text|json|markdown>  Output format (default: text)
  --min-score <0-100>            Exit 1 if any file score is below threshold
  --strict                       Exit 1 if any error finding is reported
  --budget <tokens>              Total token budget across all scanned files
  --max-file-tokens <tokens>     Per-file token warning threshold (default: 2500)
  --ignore <dir1,dir2>           Additional directories to ignore
  --no-color                     Disable ANSI colors (also honors NO_COLOR)
  -v, --version                  Print version
  -h, --help                     Show this help message

Examples:
  skill-lint .
  skill-lint ./skills --strict --min-score 85
  skill-lint . --format markdown --budget 12000
`;

function parseArgs(argv) {
  const opts = {
    target: '.',
    format: 'text',
    minScore: null,
    strict: false,
    budget: null,
    maxFileTokens: 2500,
    ignore: [],
    noColor: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '-v' || arg === '--version') {
      opts.version = true;
    } else if (arg === '--strict') {
      opts.strict = true;
    } else if (arg === '--no-color') {
      opts.noColor = true;
    } else if (arg === '--format') {
      const val = argv[++i];
      if (!['text', 'json', 'markdown'].includes(val)) {
        throw new Error(`Invalid --format "${val}". Expected text, json, or markdown.`);
      }
      opts.format = val;
    } else if (arg === '--min-score') {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val < 0 || val > 100) {
        throw new Error('--min-score must be a number between 0 and 100.');
      }
      opts.minScore = val;
    } else if (arg === '--budget') {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error('--budget must be a positive number.');
      }
      opts.budget = val;
    } else if (arg === '--max-file-tokens') {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error('--max-file-tokens must be a positive number.');
      }
      opts.maxFileTokens = val;
    } else if (arg === '--ignore') {
      const val = argv[++i] ?? '';
      opts.ignore.push(...val.split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      opts.target = arg;
    }
  }
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\nRun "skill-lint --help" for usage.\n`);
    process.exitCode = 2;
    return;
  }

  if (opts.help) {
    process.stdout.write(HELP_TEXT);
    return;
  }
  if (opts.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  let report;
  try {
    report = await lintPath(opts.target, {
      ignore: opts.ignore,
      budget: opts.budget,
      maxFileTokens: opts.maxFileTokens,
    });
  } catch (err) {
    process.stderr.write(`Error: Cannot scan "${opts.target}": ${err.message}\n`);
    process.exitCode = 2;
    return;
  }

  const color = !opts.noColor && !process.env.NO_COLOR && Boolean(process.stdout.isTTY);
  const fmtOpts = { cwd: process.cwd(), color };

  if (opts.format === 'json') {
    process.stdout.write(formatJson(report, fmtOpts) + '\n');
  } else if (opts.format === 'markdown') {
    process.stdout.write(formatMarkdown(report, fmtOpts) + '\n');
  } else {
    process.stdout.write(formatText(report, fmtOpts) + '\n');
  }

  const failedStrict = opts.strict && report.summary.errors > 0;
  const failedMinScore = opts.minScore !== null && report.files.length > 0 && report.summary.minScore < opts.minScore;
  const failedBudget = report.summary.budgetExceeded;

  if (failedStrict || failedMinScore || failedBudget) {
    process.exitCode = 1;
  }
}

main();
