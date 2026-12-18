/**
 * Compute 0-100 health score and letter grade from lint findings.
 */

export function scoreFindings(findings) {
  const totalPenalty = findings.reduce((sum, f) => sum + (f.penalty ?? 0), 0);
  const score = Math.max(0, 100 - totalPenalty);
  return { score, grade: toGrade(score), totalPenalty };
}

export function toGrade(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

export function summarizeResults(fileResults, options = {}) {
  const fileCount = fileResults.length;
  const totalTokens = fileResults.reduce((s, r) => s + r.tokens, 0);
  const totalDescriptionTokens = fileResults.reduce((s, r) => s + r.descriptionTokens, 0);
  const averageScore =
    fileCount === 0
      ? 100
      : Math.round(fileResults.reduce((s, r) => s + r.score, 0) / fileCount);
  const minScore =
    fileCount === 0 ? 100 : Math.min(...fileResults.map((r) => r.score));

  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const r of fileResults) {
    for (const f of r.findings) {
      if (f.severity === 'error') errors++;
      else if (f.severity === 'warn') warnings++;
      else infos++;
    }
  }

  const budget = options.budget ?? null;
  const budgetExceeded = budget !== null && totalTokens > budget;

  return {
    fileCount,
    totalTokens,
    totalDescriptionTokens,
    averageScore,
    averageGrade: toGrade(averageScore),
    minScore,
    errors,
    warnings,
    infos,
    budget,
    budgetExceeded,
  };
}
