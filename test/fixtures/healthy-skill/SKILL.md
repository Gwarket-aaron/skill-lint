---
name: healthy-sample-skill
description: Use when testing deterministic skill validation, progressive disclosure links, and cross-runtime compatibility checks.
---

# Healthy Sample Skill

Follow these portable, token-efficient guidelines when running checks.

## Workflow

1. Read the [reference guide](./references/guide.md) before applying changes.
2. Keep commands scoped and never run `rm -rf /` on any system.
3. Reference credentials through `$API_KEY` environment variables rather than literal strings.

```bash
node bin/skill-lint.mjs ./skills --strict --min-score 95
```
