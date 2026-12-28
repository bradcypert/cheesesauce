export const phases = ["Dawn", "Day", "Dusk", "Night"] as const;
export type Phase = (typeof phases)[number];
export function phaseAt(hour: number): Phase {
  return hour < 5 || hour >= 21
    ? "Night"
    : hour < 9
      ? "Dawn"
      : hour < 17
        ? "Day"
        : "Dusk";
}

// Local IDs stay stable across renames. Mirror three columns into a tiny glyph.
function seed(id: string) {
  let hash = 0x811c9dc5;
  for (const c of id) hash = Math.imul(hash ^ c.codePointAt(0)!, 0x01000193);
  return hash >>> 0;
}
export const landscapes = ["Lake", "Peaks", "Coast", "City"] as const;
export type Landscape = (typeof landscapes)[number];
export function landscapeFor(id?: string) {
  return id ? landscapes[seed(id) % landscapes.length] : "Lake";
}
export function projectMark(id: string) {
  const hash = seed(id);
  let path = "";
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 5; x++) {
      const bit = y * 3 + Math.min(x, 4 - x);
      if (hash & (1 << bit) || (y === 2 && x === 2))
        path += "M" + x + " " + y + "h1v1h-1Z";
    }
  }
  return {
    path,
    color: ["#ffc76a", "#a4d3ff", "#d3aff8", "#f7aab2", "#93dfc2", "#f3b692"][
      (hash >>> 16) % 6
    ],
  };
}
