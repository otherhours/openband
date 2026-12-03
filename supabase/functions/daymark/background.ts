import { sourceAffinity } from "./continuity.ts";
import { distinctReports, sourceNote, type ReportingSource } from "./editor_rank.ts";

export const BACKGROUND_DAYS = 28;

/** An older source can supply an angle the day's reporting lacks. It is never
 * counted as a new development in the story's timeline. */
export function backgroundPick(coverage: ReportingSource[], candidates: ReportingSource[], cutoff: number, newsFrom: number) {
  const lead = coverage[0];
  if (!lead) return null;
  const roles = new Set(coverage.map(article => sourceNote(article, false).role));
  const oldest = cutoff - BACKGROUND_DAYS * 86400000;
  const candidatesWithoutCopies = distinctReports([...coverage, ...candidates]);
  let pick: ReportingSource | null = null;
  let best = 0;
  for (const candidate of candidatesWithoutCopies.slice(coverage.length)) {
    const date = Date.parse(candidate.published);
    if (!(date >= oldest && date < newsFrom) || !candidate.resolved || candidate.topic !== lead.topic) continue;
    if (coverage.some(article => article.id === candidate.id || article.title.toLowerCase() === candidate.title.toLowerCase())) continue;
    const { role } = sourceNote(candidate, false);
    if (roles.has(role) || (role !== "Background" && role !== "Primary source")) continue;
    const match = sourceAffinity(lead, candidate);
    if (match >= 0.65 && (match > best || (match === best && date > Date.parse(pick!.published)))) {
      pick = candidate;
      best = match;
    }
  }
  return pick;
}
