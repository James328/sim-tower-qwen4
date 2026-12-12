
// M6 local blueprint gallery: saved designs live in localStorage (no backend).
// Each entry stores the encoded code plus a display date; the gallery shows
// them newest-first and lets the player load or delete.

export const GALLERY_KEY = "skyrise:blueprints";
export const GALLERY_MAX = 12;

export interface GalleryEntry {
  name: string;
  date: string; // ISO date the design was saved
  code: string; // SB1.... (already checksummed)
}

export function loadGallery(): GalleryEntry[] {
  try {
    const raw = localStorage.getItem(GALLERY_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (e): e is GalleryEntry =>
        typeof e === "object" &&
        e !== null &&
        typeof (e as GalleryEntry).name === "string" &&
        typeof (e as GalleryEntry).code === "string",
    );
  } catch {
    return [];
  }
}

function persist(entries: GalleryEntry[]): void {
  localStorage.setItem(GALLERY_KEY, JSON.stringify(entries));
}

export function saveToGallery(entry: GalleryEntry): GalleryEntry[] {
  const list = loadGallery().filter((e) => e.code !== entry.code);
  list.unshift(entry);
  const trimmed = list.slice(0, GALLERY_MAX);
  persist(trimmed);
  return trimmed;
}

export function removeFromGallery(code: string): GalleryEntry[] {
  const list = loadGallery().filter((e) => e.code !== code);
  persist(list);
  return list;
}
