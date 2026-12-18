# skill-lint

[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#why-skill-lint)
[![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18.0.0-blue.svg)](#30-second-quickstart)
[![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey.svg)](#license)

Zero-dependency static linter, token budget auditor, and trigger-collision detector for AI agent skills and instruction files.

## Why `skill-lint`?

Agent instruction files rot faster than application code:

- **Silent context tax**: Every `SKILL.md` frontmatter `description` and root `AGENTS.md` / `CLAUDE.md` is injected into the prompt every turn. A 400-token description or 5,000-token monolith burns budget before the user types a word.
- **Trigger collisions**: Two skills with overlapping keywords (e.g., both claiming "deploy cloudflare worker api") compete for model selection and route inconsistently.
- **Silent runtime failures**: Broken relative links to reference docs, unclosed code fences, and hardcoded machine paths (`/Users/alice/...`) break progressive disclosure without raising an error.
- **Unsafe defaults**: Destructive wildcard shell instructions and accidentally pasted token prefixes slip into shared team rulesets.

`skill-lint` checks all of these offline in milliseconds with pure Node.js ESM, zero external packages, and zero LLM calls.

## How It Compares

| Capability | `skill-lint` | Manual Review | Generic LLM Prompt | Runtime Compressors (e.g. `context-mode`) |
| --- | --- | --- | --- | --- |
| Deterministic 0-100 score | Yes | No | No | No |
| Runs offline, zero API cost | Yes | Yes | No | Partial |
| CI gate (`--strict`, `--min-score`, `--budget`) | Yes | No | No | No |
| Cross-file trigger collision (`SL030`, `SL031`) | Yes | Rare | Unreliable | No |
| CJK + Latin/code token estimation | Yes | No | No | Runtime only |
| Works before runtime | Static check | Static check | Ad-hoc | Runtime hook |

## 30-Second Quickstart

```bash
git clone https://github.com/Gwarket-aaron/skill-lint.git
cd skill-lint
node bin/skill-lint.mjs .
```

Run the test suite and self-lint the bundled skill:

```bash
npm test
npm run lint:self
```

Once published to npm, run directly without cloning:

```bash
npx skill-lint .
```

## Sample CLI Output

```text
skill-lint  scanned 3 file(s)

skills/deploy-worker/SKILL.md  36/100 (F)  [skill] ~2840 tok
  WARN  SL010 L1  Estimated 2840 tokens exceeds recommended limit (2500). (-10)
        fix: Trim verbose examples or move reference tables into `references/*.md` for progressive disclosure.
  WARN  SL011 L42  Section "Deployment Steps" is ~740 tokens without sub-links. (-6)
        fix: Break into smaller subsections or offload deep details to `references/`.
  WARN  SL013 L2  Frontmatter description is ~148 tokens (recommended <= 120). (-8)
        fix: Skill descriptions are injected into every turn; keep it concise and move details to the body.
  ERROR SL020 L89  Broken relative link: "./references/wrangler-flags.md" (file not found). (-12)
        fix: Create the referenced file or update the relative path.
  WARN  SL021 L104  Hardcoded user-specific absolute path detected ("/Users/karen/"). (-6)
        fix: Replace with a relative path, `~/...`, or an environment variable so the skill stays portable.
  WARN  SL031 L3  High trigger overlap (62%) with "cf-deploy" (shared: cloudflare, worker, deploy, wrangler). (-7)
        fix: Sharpen each skill description with distinct trigger keywords and explicit exclusions.
  ERROR SL040 L118  Dangerous wildcard or destructive pattern: `command(*)`. (-15)
        fix: Scope commands narrowly (e.g. `command(git status)`) or explicitly warn against using wildcards.

skills/cf-deploy/SKILL.md  95/100 (A)  [skill] ~960 tok
  WARN  SL003 L3  Description lacks an explicit trigger phrase. (-5)
        fix: Include when to activate this skill (e.g. "Use when the user asks to...").

skills/skill-lint/SKILL.md  100/100 (A)  [skill] ~626 tok
  OK  No issues found.

Summary
  Average score : 77/100 (C) (lowest: 36/100)
  Total tokens  : ~4426 (frontmatter descriptions: ~248/turn)
  Findings      : 2 error(s), 6 warning(s), 0 info
```

## Rule Reference

`skill-lint` starts each file at `100` and deducts penalties per finding (clamped to `0-100`).

| Rule | Severity | Penalty | Target | Description |
| --- | --- | --- | --- | --- |
| `SL001` | `error` | -20 | `SKILL.md`, `.mdc` | Missing or malformed YAML frontmatter |
| `SL002` | `error` | -15 | `SKILL.md` | Missing required `name` / `description`, or non-kebab-case `name` |
| `SL003` | `warn` | -5 | `SKILL.md` | Description too short (`<25` chars) or vague / missing trigger phrase (e.g. `Use when...`) |
| `SL010` | `warn` / `error` | -10 / -20 | All | Estimated token count exceeds threshold (default warn `>2500`, error `>6000`; calibrated CJK + Latin/code heuristic) |
| `SL011` | `warn` | -6 | All | Single heading section exceeds `600` tokens without progressive disclosure |
| `SL012` | `info` | -3 | All | Duplicate instruction lines or bullets wasting context |
| `SL013` | `warn` | -8 | `SKILL.md`, `.mdc` | Frontmatter `description` exceeds `120` tokens (injected every turn) |
| `SL020` | `error` | -12 | All | Broken relative Markdown link pointing to a missing local file |
| `SL021` | `warn` | -6 | All | Hardcoded machine-specific absolute path (`/Users/...`, `C:\Users\...`, `/home/...`) |
| `SL022` | `warn` | -5 | All | Unclosed fenced code block |
| `SL030` | `warn` | -8 | `SKILL.md` | Duplicate skill `name` across scanned files |
| `SL031` | `warn` | -7 | `SKILL.md` | High trigger-keyword overlap (Jaccard similarity `>= 0.55`) between two skills |
| `SL040` | `error` | -15 | All | Dangerous wildcard command pattern (`rm -rf /`, `command(*)`, `chmod -R 777`) |
| `SL041` | `info` | -2 | All | Possible hardcoded secret or token prefix (`sk-`, `ghp_`, `AIza`, `AKIA`) |

## Cross-Agent Compatibility Matrix

`skill-lint` auto-discovers instruction files across five major coding agent ecosystems:

| Agent | Discovered Files | Frontmatter Rules (`SL001`-`SL003`, `SL013`, `SL030`-`SL031`) | Budget, Integrity & Safety (`SL010`-`SL012`, `SL020`-`SL022`, `SL040`-`SL041`) |
| --- | --- | --- | --- |
| **Claude Code** | `CLAUDE.md`, `SKILL.md` | `SKILL.md` | Both |
| **Cursor** | `.cursorrules`, `.cursor/rules/*.mdc` | `.mdc` (`SL001`, `SL013`) | Both |
| **Antigravity** | `GEMINI.md`, `SKILL.md` | `SKILL.md` | Both |
| **Codex** | `AGENTS.md`, `SKILL.md` | `SKILL.md` | Both |
| **GitHub Copilot** | `.github/copilot-instructions.md` | N/A | Yes |

## CI Integration

Fail pull requests when any skill drops below score `80`, triggers an `error` rule, or pushes total instruction tokens past `15000`:

```yaml
name: Skill Lint
on:
  pull_request:
  push:
    branches: [main]

jobs:
  skill-lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npx skill-lint . --strict --min-score 80 --budget 15000
```

If running directly from a local checkout before npm publication, replace `npx skill-lint` with `node bin/skill-lint.mjs`.

## CLI Options & Programmatic API

### CLI Options

```text
skill-lint [targetPath] [options]
```

| Flag | Default | Description |
| --- | --- | --- |
| `--format <type>` | `text` | Output format: `text`, `json`, or `markdown` |
| `--min-score <0-100>` | unset | Exit `1` if any file score or average score falls below threshold |
| `--strict` | `false` | Exit `1` on any `error`-severity finding |
| `--budget <tokens>` | unset | Warn or fail when total estimated tokens across all scanned files exceed limit |
| `--max-file-tokens <tokens>` | `2500` | Override per-file `SL010` warning threshold |
| `--ignore <dir1,dir2>` | unset | Comma-separated directory names to skip in addition to defaults (`.git`, `node_modules`, `dist`, etc.) |
| `--no-color` | `false` | Disable ANSI terminal colors (also honors `NO_COLOR`) |
| `--version` | — | Print version and exit |
| `--help` | — | Print usage help and exit |

### Programmatic API

```js
import { lintPath } from 'skill-lint';

const report = await lintPath('./skills', {
  budget: 15000,
  maxFileTokens: 2500,
  ignore: ['tmp'],
});

console.log(report.summary.averageScore, report.summary.totalTokens);
if (report.summary.errors > 0 || report.summary.minScore < 80 || report.summary.budgetExceeded) {
  process.exitCode = 1;
}
```

## Bundled Self-Skill

The repository ships its own agent skill at [skills/skill-lint/SKILL.md](skills/skill-lint/SKILL.md) so coding agents can run `skill-lint` and refactor bloated instructions automatically. It is validated in CI on every push via:

```bash
npm run lint:self
```

## Roadmap

- `--fix` mode for deterministic cleanups (trailing duplicate bullets, frontmatter normalization)
- Custom rule configuration via `.skill-lintrc.json`
- SARIF output format for GitHub Code Scanning annotations
- Per-agent token budget presets

## License

[MIT](LICENSE)
