/**
 * Automatic exhibit lettering for the Master Evidence Index.
 * Sequence: A..Z, then A1..Z1, A2..Z2, ... (directive §12).
 *   index 0 -> "A", 25 -> "Z", 26 -> "A1", 51 -> "Z1", 52 -> "A2", ...
 */

export function exhibitIdForIndex(index: number): string {
  if (index < 0 || !Number.isInteger(index)) throw new Error("exhibit index must be a non-negative integer");
  const letter = String.fromCharCode(65 + (index % 26));
  const group = Math.floor(index / 26);
  return group === 0 ? letter : `${letter}${group}`;
}

/** Re-label a list of exhibits in order so ids are always A, B, C, ... regardless of edits. */
export function relabelExhibits<T extends { id: string }>(exhibits: T[]): T[] {
  return exhibits.map((ex, i) => ({ ...ex, id: exhibitIdForIndex(i) }));
}

/** Parse "A1" -> { letter: "A", group: 1 } for display/sorting if needed. */
export function parseExhibitId(id: string): { letter: string; group: number } {
  const m = /^([A-Z])(\d*)$/.exec(id);
  if (!m) throw new Error(`invalid exhibit id: ${id}`);
  return { letter: m[1], group: m[2] ? Number(m[2]) : 0 };
}
