import { CATEGORIES } from "../questions/categories";
import type { Question } from "../questions/schema";

/** The coverage table and bank-health summary `validate` prints after its findings. */
export function coverageReport(questions: Question[]): string[] {
  const published = questions.filter((q) => q.status === "published");
  const lines = ["", "Coverage", "", "  category     published   all   d1  d2  d3  d4  d5"];

  for (const category of CATEGORIES) {
    const all = questions.filter((q) => q.category === category.key);
    const pub = all.filter((q) => q.status === "published");
    const diff = [1, 2, 3, 4, 5].map((d) => pub.filter((q) => q.difficulty === d).length);
    lines.push(
      `  ${category.key.padEnd(12)} ${String(pub.length).padStart(9)} ${String(all.length).padStart(5)}  ${diff
        .map((n) => String(n).padStart(2))
        .join("  ")}`,
    );
  }

  const positions = [0, 0, 0, 0];
  for (const q of published) {
    const i = q.options.indexOf(q.answer);
    if (i >= 0) positions[i] = (positions[i] ?? 0) + 1;
  }

  const byKind: Record<string, number> = { wikipedia: 0, url: 0, none: 0 };
  for (const q of published) byKind[q.source.kind] = (byKind[q.source.kind] ?? 0) + 1;
  const sourced = published.length - (byKind.none ?? 0);
  const sourcePct = published.length ? (sourced / published.length) * 100 : 0;

  lines.push("", "Bank health", "");
  lines.push(`  total questions      ${questions.length}`);
  lines.push(`  published            ${published.length}`);
  lines.push(`  answer slots         ${positions.map((n, i) => `${"ABCD"[i]}=${n}`).join("  ")}`);
  lines.push(`  wikipedia source     ${byKind.wikipedia ?? 0}`);
  lines.push(`  url source           ${byKind.url ?? 0}`);
  lines.push(`  no source            ${byKind.none ?? 0}`);
  lines.push(`  verified coverage    ${sourcePct.toFixed(1)}%${sourcePct >= 90 ? "" : "   (target is 90%)"}`);
  const thin = CATEGORIES.filter((c) => published.filter((q) => q.category === c.key).length < 150);
  if (thin.length && published.length) {
    lines.push(`  below 150 target     ${thin.map((c) => c.key).join(", ")}`);
  }
  return lines;
}
