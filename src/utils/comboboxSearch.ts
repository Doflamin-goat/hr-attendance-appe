export function rankComboboxOptions<T extends { label: string }>(options: T[], query: string): T[] {
  const needle = query.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!needle) return options;
  const terms = needle.split(/\s+/);
  return options.map((option, index) => {
    const name = option.label.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const words = name.split(/\s+/);
    if (!terms.every((term) => words.some((word) => word.includes(term)))) return null;
    const rank = name === needle ? 0 : name.startsWith(needle) ? 1 : words.some((word) => word === needle) ? 2 : words.some((word) => word.startsWith(needle)) ? 3 : 4;
    return { option, rank, index };
  }).filter((item): item is { option: T; rank: number; index: number } => item !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index).map(({ option }) => option);
}
