---
name: skill-lint
description: Use when auditing, refactoring, or validating AI agent skill and instruction files (SKILL.md, AGENTS.md, CLAUDE.md, GEMINI.md, .cursorrules, .cursor/rules/*.mdc) for token bloat, broken links, trigger collisions, or unsafe patterns.
---

# skill-lint

Zero-dependency static analyzer for agent instruction files. Runs offline with deterministic 0-100 scoring across `SL001` through `SL041`.

## Run the Linter

Run against a repository, directory, or single file:

```bash
node bin/skill-lint.mjs .
node bin/skill-lint.mjs ./skills --strict --min-score 95
node bin/skill-lint.mjs . --format json --budget 15000
```

Once published to npm, substitute `npx skill-lint` for `node bin/skill-lint.mjs`. Use `--max-file-tokens <n>` to adjust the per-file warning threshold (default `2500`) and `--ignore <dir1,dir2>` to skip extra directories.

## Rule Categories

- **Frontmatter (`SL001`-`SL003`)**: Enforces valid YAML frontmatter on `SKILL.md` and `.mdc` files, kebab-case `name`, and a non-vague `description` at least 25 characters long with a trigger phrase.
- **Context Budget (`SL010`-`SL013`)**: Flags files over token thresholds, single sections over 600 tokens without progressive disclosure, duplicate bullet lines, and descriptions exceeding 120 tokens.
- **Integrity (`SL020`-`SL022`)**: Catches broken relative Markdown links, machine-specific user directory paths, and unclosed fenced code blocks.
- **Cross-File Collisions (`SL030`-`SL031`)**: Detects duplicate skill names and high description keyword overlap (Jaccard index at least 0.55) across scanned files.
- **Safety (`SL040`-`SL041`)**: Flags destructive wildcard shell commands and leaked credential or API key prefixes.

## Refactoring Workflow

1. Run `node bin/skill-lint.mjs <target> --format text` to inspect scores and line numbers.
2. Fix `SL001`-`SL003` first so the agent discovers and routes the skill reliably.
3. Trim `SL010`-`SL013` by tightening `description` under 80 tokens, removing repeated instructions, and splitting large sections into linked reference docs.
4. Resolve `SL020`-`SL022` broken links or open fences, then disambiguate colliding `SL030`-`SL031` trigger keywords.
5. Remove any `SL040`-`SL041` unsafe commands or token literals, then verify with `npm run lint:self`.
