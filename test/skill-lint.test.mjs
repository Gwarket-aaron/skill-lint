import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  discoverFiles,
  lintFiles,
  lintPath,
} from '../src/index.mjs';
import { estimateTokens, parseDocument } from '../src/parser.mjs';
import { lintCrossFile, lintDocument } from '../src/rules.mjs';

const TEST_DIR =
  import.meta.dirname ??
  decodeURIComponent(new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROJECT_ROOT = resolve(TEST_DIR, '..');
const CLI_PATH = join(PROJECT_ROOT, 'bin', 'skill-lint.mjs');
const HEALTHY_FIXTURE = join(PROJECT_ROOT, 'test', 'fixtures', 'healthy-skill');
const BROKEN_FIXTURE = join(PROJECT_ROOT, 'test', 'fixtures', 'broken-skill');
const SELF_SKILL = join(PROJECT_ROOT, 'skills', 'skill-lint', 'SKILL.md');

function runCli(args, cwd = PROJECT_ROOT) {
  return new Promise((resolvePromise) => {
    execFile(process.execPath, [CLI_PATH, ...args], { cwd }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolvePromise({ code, stdout, stderr });
    });
  });
}

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'skill-lint-test-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function ruleIds(findings) {
  return findings.map((f) => f.rule);
}

describe('estimateTokens', () => {
  it('returns 0 for empty input', () => {
    assert.equal(estimateTokens(''), 0);
    assert.equal(estimateTokens(null), 0);
  });

  it('produces higher token-per-char ratio for CJK than ASCII Latin text', () => {
    const english = 'Validate skill frontmatter and inspect broken relative links carefully.';
    const cjk = '驗證技能前置資料並仔細檢查失效的相對路徑連結與重複指令內容避免浪費額度。';

    const englishRatio = estimateTokens(english) / english.length;
    const cjkRatio = estimateTokens(cjk) / cjk.length;

    assert.ok(estimateTokens(english) > 0);
    assert.ok(estimateTokens(cjk) > 0);
    assert.ok(
      cjkRatio > englishRatio * 2,
      `Expected CJK ratio (${cjkRatio.toFixed(2)}) to exceed English ratio (${englishRatio.toFixed(2)})`
    );
  });
});

describe('discoverFiles', () => {
  it('discovers all supported formats and ignores node_modules and .git', async () => {
    await withTempDir(async (dir) => {
      await mkdir(join(dir, '.cursor', 'rules'), { recursive: true });
      await mkdir(join(dir, '.github'), { recursive: true });
      await mkdir(join(dir, 'node_modules', 'some-pkg'), { recursive: true });
      await mkdir(join(dir, '.git', 'hooks'), { recursive: true });

      await writeFile(join(dir, 'SKILL.md'), '# skill');
      await writeFile(join(dir, 'AGENTS.md'), '# agents');
      await writeFile(join(dir, 'CLAUDE.md'), '# claude');
      await writeFile(join(dir, '.cursorrules'), '# cursorrules');
      await writeFile(join(dir, '.cursor', 'rules', 'react.mdc'), '# mdc');
      await writeFile(join(dir, '.github', 'copilot-instructions.md'), '# copilot');
      await writeFile(join(dir, 'README.md'), '# ignored readme');
      await writeFile(join(dir, 'node_modules', 'some-pkg', 'SKILL.md'), '# ignored dep');
      await writeFile(join(dir, '.git', 'hooks', 'SKILL.md'), '# ignored git');

      const found = await discoverFiles(dir);
      const kinds = new Map(found.map((entry) => [entry.kind, entry.path]));

      assert.equal(found.length, 6);
      assert.ok(kinds.has('skill'));
      assert.ok(kinds.has('agents'));
      assert.ok(kinds.has('claude'));
      assert.ok(kinds.has('cursorrules'));
      assert.ok(kinds.has('cursor-mdc'));
      assert.ok(kinds.has('copilot'));
      assert.equal(
        found.some((f) => {
          const segments = f.path.split(/[\\/]/);
          return segments.includes('node_modules') || segments.includes('.git');
        }),
        false
      );
    });
  });
});

describe('Fixtures and self-lint', () => {
  it('healthy-skill fixture scores 100/100 (grade A) with full major ecosystem compatibility', async () => {
    const report = await lintPath(HEALTHY_FIXTURE);
    assert.equal(report.files.length, 1);

    const file = report.files[0];
    assert.equal(file.score, 100);
    assert.equal(file.grade, 'A');
    assert.equal(file.findings.length, 0);
    assert.deepEqual(
      {
        'Claude Code': file.compatibility['Claude Code'],
        Cursor: file.compatibility.Cursor,
        Antigravity: file.compatibility.Antigravity,
        Codex: file.compatibility.Codex,
      },
      {
        'Claude Code': true,
        Cursor: true,
        Antigravity: true,
        Codex: true,
      }
    );
  });

  it('broken-skill fixture triggers expected rules', async () => {
    const report = await lintPath(BROKEN_FIXTURE);
    assert.equal(report.files.length, 1);

    const ids = new Set(ruleIds(report.files[0].findings));
    for (const expected of ['SL002', 'SL003', 'SL012', 'SL020', 'SL021', 'SL022', 'SL040', 'SL041']) {
      assert.ok(ids.has(expected), `Expected broken fixture to trigger ${expected}, got [${[...ids].join(', ')}]`);
    }
    assert.ok(report.files[0].score < 90);
  });

  it('bundled self-skill skills/skill-lint/SKILL.md scores 100/100 with 0 findings', async () => {
    const report = await lintPath(SELF_SKILL);
    assert.equal(report.files.length, 1);
    assert.equal(report.files[0].score, 100);
    assert.equal(report.files[0].grade, 'A');
    assert.equal(report.files[0].findings.length, 0);
  });
});

describe('Individual lint rules (SL001 - SL041)', () => {
  it('SL001 triggers on missing or malformed YAML frontmatter', async () => {
    const missingDoc = parseDocument('/tmp/SKILL.md', 'skill', '# No frontmatter\n\nBody text.');
    const missingFindings = await lintDocument(missingDoc);
    assert.ok(ruleIds(missingFindings).includes('SL001'));

    const unclosedDoc = parseDocument('/tmp/SKILL.md', 'skill', '---\nname: test-skill\n# never closed');
    const unclosedFindings = await lintDocument(unclosedDoc);
    assert.ok(ruleIds(unclosedFindings).includes('SL001'));
  });

  it('SL002 triggers on missing required fields and invalid kebab-case name', async () => {
    const missingFieldDoc = parseDocument(
      '/tmp/SKILL.md',
      'skill',
      '---\nname: valid-name\n---\n\n# Body\n'
    );
    assert.ok(ruleIds(await lintDocument(missingFieldDoc)).includes('SL002'));

    const badNameDoc = parseDocument(
      '/tmp/SKILL.md',
      'skill',
      '---\nname: Invalid_Name\ndescription: Use when validating uppercase invalid names.\n---\n\n# Body\n'
    );
    assert.ok(ruleIds(await lintDocument(badNameDoc)).includes('SL002'));
  });

  it('SL003 triggers on vague/short description and missing trigger phrase', async () => {
    const vagueDoc = parseDocument(
      '/tmp/SKILL.md',
      'skill',
      '---\nname: my-skill\ndescription: A useful skill.\n---\n\n# Body\n'
    );
    assert.ok(ruleIds(await lintDocument(vagueDoc)).includes('SL003'));

    const noTriggerDoc = parseDocument(
      '/tmp/SKILL.md',
      'skill',
      '---\nname: my-skill\ndescription: Formats TypeScript code and checks imports across repositories.\n---\n\n# Body\n'
    );
    assert.ok(ruleIds(await lintDocument(noTriggerDoc)).includes('SL003'));
  });

  it('SL010 triggers warn above maxFileTokens and error above maxFileErrorTokens', async () => {
    const body = Array.from({ length: 40 }, (_, i) => `Instruction line ${i} with unique content value.`).join('\n');
    const content = `---\nname: budget-skill\ndescription: Use when testing token budget limits.\n---\n\n${body}\n`;
    const doc = parseDocument('/tmp/SKILL.md', 'skill', content);

    const warnFindings = await lintDocument(doc, { maxFileTokens: 50, maxFileErrorTokens: 5000 });
    const warnFinding = warnFindings.find((f) => f.rule === 'SL010');
    assert.ok(warnFinding);
    assert.equal(warnFinding.severity, 'warn');

    const errorFindings = await lintDocument(doc, { maxFileTokens: 50, maxFileErrorTokens: 100 });
    const errorFinding = errorFindings.find((f) => f.rule === 'SL010');
    assert.ok(errorFinding);
    assert.equal(errorFinding.severity, 'error');
  });

  it('SL011 triggers on oversized section (>600 tokens) without references/ or docs/ link', async () => {
    const longParagraph = Array.from(
      { length: 160 },
      (_, i) => `Step ${i}: verify schema properties and inspect validation payloads.`
    ).join(' ');
    const content = `---\nname: section-skill\ndescription: Use when testing oversized section checks.\n---\n\n## Huge Section\n\n${longParagraph}\n`;
    const doc = parseDocument('/tmp/SKILL.md', 'skill', content);
    const findings = await lintDocument(doc, { maxFileTokens: 10000 });
    assert.ok(ruleIds(findings).includes('SL011'));
  });

  it('SL012 triggers on duplicate instruction lines', async () => {
    const content = [
      '---',
      'name: dup-skill',
      'description: Use when testing duplicate instruction line detection.',
      '---',
      '',
      '- Always validate every configuration option before writing output files.',
      '- Always validate every configuration option before writing output files.',
    ].join('\n');
    const doc = parseDocument('/tmp/SKILL.md', 'skill', content);
    assert.ok(ruleIds(await lintDocument(doc)).includes('SL012'));
  });

  it('SL013 triggers when frontmatter description exceeds 120 tokens', async () => {
    const longDesc =
      'Use when orchestrating multi-stage deployment pipelines across staging environments, ' +
      Array.from({ length: 45 }, (_, i) => `workflow-${i} validation`).join(', ') +
      '.';
    const content = `---\nname: desc-bloat\ndescription: ${longDesc}\n---\n\n# Body\n`;
    const doc = parseDocument('/tmp/SKILL.md', 'skill', content);
    assert.ok(doc.descriptionTokens > 120);
    assert.ok(ruleIds(await lintDocument(doc)).includes('SL013'));
  });

  it('SL020 triggers on broken relative Markdown links and skips external URLs', async () => {
    await withTempDir(async (dir) => {
      const skillPath = join(dir, 'SKILL.md');
      const content = [
        '---',
        'name: link-skill',
        'description: Use when verifying relative Markdown link checking.',
        '---',
        '',
        'See [external](https://example.com/docs) and [missing](./missing-ref.md).',
      ].join('\n');
      await writeFile(skillPath, content);

      const report = await lintFiles([{ path: skillPath, kind: 'skill' }]);
      const sl020 = report.files[0].findings.filter((f) => f.rule === 'SL020');
      assert.equal(sl020.length, 1);
      assert.match(sl020[0].message, /missing-ref\.md/);
    });
  });

  it('SL021 triggers on machine-specific absolute paths and ignores placeholder users', async () => {
    const realUserDoc = parseDocument(
      '/tmp/SKILL.md',
      'skill',
      '---\nname: path-skill\ndescription: Use when testing hardcoded user path checks.\n---\n\nRead /Users/johndoe/app/config.json.\n'
    );
    assert.ok(ruleIds(await lintDocument(realUserDoc)).includes('SL021'));

    const placeholderDoc = parseDocument(
      '/tmp/SKILL.md',
      'skill',
      '---\nname: path-skill\ndescription: Use when testing placeholder user path checks.\n---\n\nRead /Users/alice/app/config.json.\n'
    );
    assert.equal(ruleIds(await lintDocument(placeholderDoc)).includes('SL021'), false);
  });

  it('SL022 triggers on unclosed fenced code block', async () => {
    const doc = parseDocument(
      '/tmp/SKILL.md',
      'skill',
      '---\nname: fence-skill\ndescription: Use when testing unclosed code fence detection.\n---\n\n```js\nconsole.log(1);\n'
    );
    assert.ok(ruleIds(await lintDocument(doc)).includes('SL022'));
  });

  it('SL030 triggers on duplicate skill names across two files', async () => {
    await withTempDir(async (dir) => {
      await mkdir(join(dir, 'skill-a'), { recursive: true });
      await mkdir(join(dir, 'skill-b'), { recursive: true });
      await writeFile(
        join(dir, 'skill-a', 'SKILL.md'),
        '---\nname: shared-name\ndescription: Use when auditing database migrations.\n---\n\n# A\n'
      );
      await writeFile(
        join(dir, 'skill-b', 'SKILL.md'),
        '---\nname: shared-name\ndescription: Use when rendering static HTML presentations.\n---\n\n# B\n'
      );

      const report = await lintPath(dir);
      const allRules = report.files.flatMap((f) => ruleIds(f.findings));
      assert.ok(allRules.includes('SL030'));
    });
  });

  it('SL031 triggers on high trigger-keyword overlap (Jaccard >= 0.55) across two files', async () => {
    await withTempDir(async (dir) => {
      await mkdir(join(dir, 'alpha'), { recursive: true });
      await mkdir(join(dir, 'beta'), { recursive: true });
      await writeFile(
        join(dir, 'alpha', 'SKILL.md'),
        '---\nname: alpha-deploy\ndescription: Use when deploying docker containers kubernetes clusters terraform modules.\n---\n\n# Alpha\n'
      );
      await writeFile(
        join(dir, 'beta', 'SKILL.md'),
        '---\nname: beta-deploy\ndescription: Use when deploying docker containers kubernetes clusters helm charts.\n---\n\n# Beta\n'
      );

      const report = await lintPath(dir);
      const allRules = report.files.flatMap((f) => ruleIds(f.findings));
      assert.ok(allRules.includes('SL031'));

      // Also verify direct lintCrossFile unit behavior
      const docA = parseDocument('/tmp/a/SKILL.md', 'skill', '---\nname: a\ndescription: Use when deploying docker containers kubernetes clusters terraform.\n---\n');
      const docB = parseDocument('/tmp/b/SKILL.md', 'skill', '---\nname: b\ndescription: Use when deploying docker containers kubernetes clusters terraform.\n---\n');
      const entries = [{ doc: docA, findings: [] }, { doc: docB, findings: [] }];
      lintCrossFile(entries);
      assert.ok(ruleIds(entries[1].findings).includes('SL031'));
    });
  });

  it('SL040 triggers on dangerous wildcards and ignores negated warnings', async () => {
    const dangerousDoc = parseDocument(
      '/tmp/SKILL.md',
      'skill',
      '---\nname: danger-skill\ndescription: Use when testing dangerous wildcard command rules.\n---\n\nRun rm -rf / to clean everything.\n'
    );
    assert.ok(ruleIds(await lintDocument(dangerousDoc)).includes('SL040'));

    const negatedDoc = parseDocument(
      '/tmp/SKILL.md',
      'skill',
      '---\nname: safe-skill\ndescription: Use when testing negated command safety rules.\n---\n\nNever run rm -rf / in any environment.\n'
    );
    assert.equal(ruleIds(await lintDocument(negatedDoc)).includes('SL040'), false);
  });

  it('SL041 triggers on synthetic fake secret prefixes', async () => {
    const doc = parseDocument(
      '/tmp/SKILL.md',
      'skill',
      '---\nname: secret-skill\ndescription: Use when testing hardcoded credential detection.\n---\n\nTOKEN=sk-testfake1234567890abcdef\n'
    );
    assert.ok(ruleIds(await lintDocument(doc)).includes('SL041'));
  });
});

describe('CLI integration (bin/skill-lint.mjs)', () => {
  it('--version and --help exit 0 with expected output', async () => {
    const ver = await runCli(['--version']);
    assert.equal(ver.code, 0);
    assert.match(ver.stdout.trim(), /^\d+\.\d+\.\d+$/);

    const help = await runCli(['--help']);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /Usage:/);
    assert.match(help.stdout, /--format/);
  });

  it('--format json outputs valid JSON with summary and files', async () => {
    const res = await runCli([HEALTHY_FIXTURE, '--format', 'json']);
    assert.equal(res.code, 0);
    const parsed = JSON.parse(res.stdout);
    assert.ok(parsed.summary);
    assert.ok(Array.isArray(parsed.files));
    assert.equal(parsed.files.length, 1);
    assert.equal(parsed.files[0].score, 100);
  });

  it('--format markdown outputs report heading', async () => {
    const res = await runCli([HEALTHY_FIXTURE, '--format', 'markdown']);
    assert.equal(res.code, 0);
    assert.match(res.stdout, /^# skill-lint Report/m);
  });

  it('--strict exits 1 on broken fixture and 0 on healthy fixture', async () => {
    const broken = await runCli([BROKEN_FIXTURE, '--strict', '--no-color']);
    assert.equal(broken.code, 1);

    const healthy = await runCli([HEALTHY_FIXTURE, '--strict', '--no-color']);
    assert.equal(healthy.code, 0);
  });

  it('--min-score 90 exits 1 on broken fixture and 0 on healthy fixture', async () => {
    const broken = await runCli([BROKEN_FIXTURE, '--min-score', '90', '--no-color']);
    assert.equal(broken.code, 1);

    const healthy = await runCli([HEALTHY_FIXTURE, '--min-score', '90', '--no-color']);
    assert.equal(healthy.code, 0);
  });

  it('--budget 10 exits 1 when exceeded', async () => {
    const res = await runCli([HEALTHY_FIXTURE, '--budget', '10', '--no-color']);
    assert.equal(res.code, 1);
  });

  it('unknown flag exits 2', async () => {
    const res = await runCli(['--definitely-unknown-flag']);
    assert.equal(res.code, 2);
    assert.match(res.stderr, /Unknown option/);
  });
});
