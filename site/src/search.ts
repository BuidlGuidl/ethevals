// Every word of the search must appear in some field, in any order and any case. An empty search matches everything.
export function matchesSearch(search: string, fields: readonly (string | null)[]): boolean {
  const text = fields.filter((field) => field !== null).join("\n").toLowerCase();
  return search.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}
