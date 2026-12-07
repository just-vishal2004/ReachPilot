/**
 * This small alias map contains spelling and abbreviation aliases only. It
 * intentionally does not infer that two different skills or industries are
 * equivalent; additions require curator review and regression coverage.
 */
export const MATCHING_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  js: "javascript",
  javascript: "javascript",
  ts: "typescript",
  typescript: "typescript",
  "node js": "nodejs",
  nodejs: "nodejs",
  cplusplus: "cplusplus",
  "c plus plus": "cplusplus",
  csharp: "csharp",
  "c sharp": "csharp",
  dotnet: "dotnet",
  "dot net": "dotnet",
});

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "by", "for", "from", "had", "has",
  "have", "in", "into", "is", "it", "its", "of", "on", "or", "our", "the", "their", "this", "to",
  "was", "were", "with", "you", "your",
]);

/** Unicode/case/punctuation normalization shared by exact term matching. */
export function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/c\s*\+\s*\+/gu, " cplusplus ")
    .replace(/c\s*#/gu, " csharp ")
    .replace(/\.\s*net\b/gu, " dotnet ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
}

/**
 * Return whole tokens and consecutive phrases up to four words long. Matching
 * is by equality of these terms, never substring or fuzzy comparison.
 */
export function extractMatchingTerms(values: Array<string | null | undefined>): string[] {
  const terms = new Set<string>();

  for (const value of values) {
    if (!value) continue;
    const tokens = normalizeText(value).split(" ").filter(Boolean);
    for (let start = 0; start < tokens.length; start += 1) {
      for (let length = 1; length <= 4 && start + length <= tokens.length; length += 1) {
        const phrase = tokens.slice(start, start + length).join(" ");
        if (phrase.split(" ").every((token) => STOP_WORDS.has(token))) continue;
        const canonical = MATCHING_ALIASES[phrase] ?? phrase;
        if (canonical.length > 2 || MATCHING_ALIASES[phrase]) terms.add(canonical);
      }
    }
  }

  return [...terms].sort((left, right) => left.localeCompare(right, "en"));
}
