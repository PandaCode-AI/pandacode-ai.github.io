// The catalog's rules, without any page or network: easy to test.

// The sleeve sizes the app has a name for.
export const SLEEVE_NAMES = [
  'standard', 'standard_american', 'standard_european', 'mini', 'mini_american',
  'mini_european', 'tarot', 'square', 'round', 'large', 'oversized', 'magnum',
  'north_sea',
];

export const THEME_COLORS = ['#F4805C', '#6C5CE6', '#D7F23B'];
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export const FILTERS = [
  ['all', 'All'],
  ['base', 'Base games'],
  ['expansion', 'Expansions'],
  ['no_cover', 'No cover'],
  ['no_pt', 'No Portuguese'],
  ['no_sleeves', 'No sleeves'],
  ['unverified', 'Sleeves unverified'],
  ['no_bgg', 'No BGG id'],
];

const blank = (v) => v == null || String(v).trim() === '';

const TESTS = {
  all: () => true,
  base: (g) => !g.base_game_id,
  expansion: (g) => !!g.base_game_id,
  no_cover: (g) => blank(g.art_path),
  no_pt: (g) => blank(g.name_pt) || blank(g.tagline_pt) || blank(g.headline_pt) || blank(g.description_pt),
  no_sleeves: (g) => !g.sleeves || g.sleeves.length === 0,
  unverified: (g) => !g.sleeves_verified,
  no_bgg: (g) => g.bgg_id == null,
};

export function fold(text) {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export function filterGames(games, query, filter) {
  const test = TESTS[filter] ?? TESTS.all;
  const q = fold(query).trim();
  return games.filter((g) => test(g) && (!q || fold(g.name).includes(q) || fold(g.name_pt).includes(q)));
}

export function health(games) {
  const out = {};
  for (const [key] of FILTERS) out[key] = games.filter(TESTS[key]).length;
  return out;
}

/** Reads the file's type from its first bytes, not from its name. */
export function imageType(bytes) {
  const b = bytes;
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: 'png', mime: 'image/png' };
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { ext: 'gif', mime: 'image/gif' };
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { ext: 'webp', mime: 'image/webp' };
  return null;
}

/** `<game id>/<first 16 hex of the file's SHA-256>.<type>`, like tool/box_art.py. */
export async function artPath(gameId, bytes, ext) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${gameId}/${hex.slice(0, 16)}.${ext}`;
}

/** The measure as the app stores it: "63.5 x 88 mm". Null if it isn't one. */
export function normalizeMeasure(text) {
  const m = String(text).trim().replace(/,/g, '.').replace(/[×x]/gi, 'x')
    .match(/^(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*(?:mm)?$/);
  return m ? `${Number(m[1])} x ${Number(m[2])} mm` : null;
}

/** Checks a game's form values. Returns { errors: [], row } (row only when valid). */
export function buildRow(f) {
  const errors = [];
  const int = (v) => (blank(v) ? null : Number(v));
  const need = (v, label) => { if (blank(v)) errors.push(`${label} is required.`); };
  need(f.name, 'Name');
  const minP = int(f.min_players), maxP = int(f.max_players);
  const minM = int(f.min_minutes), maxM = int(f.max_minutes), age = int(f.min_age);
  for (const [v, label] of [[minP, 'Min players'], [maxP, 'Max players'], [minM, 'Min minutes'], [maxM, 'Max minutes'], [age, 'Min age']]) {
    if (v == null || !Number.isInteger(v) || v < 0) errors.push(`${label} must be a whole number.`);
  }
  if (minP != null && maxP != null && minP > maxP) errors.push('Min players is above max players.');
  if (minM != null && maxM != null && minM > maxM) errors.push('Min minutes is above max minutes.');
  const bgg = int(f.bgg_id);
  if (bgg != null && (!Number.isInteger(bgg) || bgg <= 0)) errors.push('BGG id must be a positive whole number.');
  if (!blank(f.theme_color) && !/^#[0-9a-fA-F]{6}$/.test(f.theme_color)) errors.push('Colour must look like #AABBCC.');

  const sleeves = [];
  for (const [i, s] of (f.sleeves ?? []).entries()) {
    const measure = normalizeMeasure(s.measure);
    const qty = Number(s.quantity);
    if (!measure) errors.push(`Sleeve ${i + 1}: write the size like 63.5 x 88 mm.`);
    if (!Number.isInteger(qty) || qty <= 0) errors.push(`Sleeve ${i + 1}: the count must be a whole number above 0.`);
    if (!blank(s.name) && !SLEEVE_NAMES.includes(s.name)) errors.push(`Sleeve ${i + 1}: unknown size name.`);
    sleeves.push({ name: blank(s.name) ? null : s.name, label: blank(s.label) ? null : s.label.trim(), measure, quantity: qty });
  }
  if (sleeves.length > 12) errors.push('At most 12 sleeve sizes.');
  if (f.sleeves_verified && sleeves.length === 0) errors.push('Sleeves can only be verified when there are some.');
  if (errors.length) return { errors };

  const text = (v) => (blank(v) ? null : String(v).trim());
  return {
    errors,
    row: {
      name: f.name.trim(),
      tagline: (f.tagline ?? '').trim(),
      headline: (f.headline ?? '').trim(),
      description: (f.description ?? '').trim(),
      name_pt: text(f.name_pt), tagline_pt: text(f.tagline_pt),
      headline_pt: text(f.headline_pt), description_pt: text(f.description_pt),
      min_players: minP, max_players: maxP, min_minutes: minM, max_minutes: maxM, min_age: age,
      theme_color: text(f.theme_color), bgg_id: bgg,
      base_game_id: text(f.base_game_id),
      sleeves: sleeves.length ? sleeves : null,
      sleeves_verified: sleeves.length ? !!f.sleeves_verified : false,
    },
  };
}
