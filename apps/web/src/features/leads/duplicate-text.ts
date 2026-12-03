// How a lead's duplicate flag is put into words (owner: Dev 5; manual test report 2026-12-02, DEF-17). Pure, no React.

/** "an exact duplicate", "a possible duplicate": the article follows the word. */
export function duplicatePhrase(flag: string): string {
  const word = flag.toLowerCase().replace(/_/g, ' ');
  return `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word} duplicate`;
}

/** The other leads a lead may duplicate, each once, never the lead itself. */
export function duplicateCandidates(leadId: string, ids: readonly string[] | null | undefined): string[] {
  return [...new Set((ids ?? []).filter((c) => c && c !== leadId))];
}
