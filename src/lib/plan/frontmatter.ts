/**
 * Surgical edits to a markdown file's frontmatter block.
 *
 * Export rewrites content files, and the safe way to do that is to change the
 * few keys the editor owns and leave every other byte alone. Re-serializing
 * from parsed values would lose three things the repo actually has:
 *
 *   - unknown keys. zod strips anything outside the schema, so a re-emit would
 *     delete it silently.
 *   - comments and blank lines.
 *   - authored formatting (block vs flow sequences, quoting style).
 *
 * So this operates on TEXT. It only understands top-level keys, which is all
 * the editor ever touches: `city`, `start`, `end`, `name`,
 * `parent`, `date`, `title`, `category`. Nested structures (`lodging`,
 * `arrive`, `there`, `cities`) are never edited — only carried across, which
 * needs no parsing at all.
 *
 * Setting a key to the value it already has is a byte-level no-op. That is
 * what makes the round-trip assertion in seed.ts meaningful:
 * an unedited plan must export byte-identical files.
 */

export interface SplitFile {
  frontmatter: string;
  body: string;
}

const FENCE = '---';
/** A top-level key: no indent, an identifier, a colon. */
const TOP_LEVEL_KEY = /^([A-Za-z_][A-Za-z0-9_-]*):/;

/**
 * Split `---\nfrontmatter\n---\nbody` into its two halves.
 * `joinMarkdown(splitMarkdown(raw)) === raw` for any file with frontmatter.
 */
export function splitMarkdown(raw: string): SplitFile {
  if (!raw.startsWith(`${FENCE}\n`)) {
    throw new Error('[plan] markdown file has no opening frontmatter fence');
  }
  const rest = raw.slice(FENCE.length + 1);
  const end = rest.search(/^---\n/m);
  if (end < 0) {
    throw new Error('[plan] markdown file has no closing frontmatter fence');
  }
  return {
    // Drop the newline that belongs to the closing fence, not to the content.
    frontmatter: rest.slice(0, end).replace(/\n$/, ''),
    body: rest.slice(end + FENCE.length + 1),
  };
}

export const joinMarkdown = (file: SplitFile): string =>
  `${FENCE}\n${file.frontmatter}\n${FENCE}\n${file.body}`;

/**
 * The line range a top-level key occupies — the key's own line plus every
 * indented or list continuation line under it.
 */
function extentOf(lines: string[], key: string): { from: number; to: number } | null {
  const from = lines.findIndex((l) => TOP_LEVEL_KEY.exec(l)?.[1] === key);
  if (from < 0) return null;
  let to = from + 1;
  while (to < lines.length && !TOP_LEVEL_KEY.test(lines[to])) to++;
  return { from, to };
}

/** A key's own line, split so its trailing comment can be kept. */
function splitLine(line: string): { value: string; comment: string } {
  const text = line.slice(line.indexOf(':') + 1);
  const m = /^\s*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|.*?)(\s+#.*|\s*)$/.exec(text);
  return { value: m?.[1] ?? text.trim(), comment: m?.[2].trimEnd() ?? '' };
}

/** The value a scalar stands for, so `"Tokyo"` and `Tokyo` compare equal. */
function meaning(scalar: string): string {
  if (/^".*"$/.test(scalar)) return scalar.slice(1, -1).replace(/\\(["\\])/g, '$1');
  if (/^'.*'$/.test(scalar)) return scalar.slice(1, -1).replace(/''/g, "'");
  return /^\d+(\.\d+)?$/.test(scalar) ? String(Number(scalar)) : scalar;
}

/**
 * Set a top-level key to `value`, which is the whole replacement text without
 * the key (`setKey(fm, 'start', '2027-03-01')` writes `start: 2027-03-01`).
 * Appends the key when it isn't there, after `after` when that key exists.
 *
 * A key that already MEANS `value` is left exactly as authored — quoted,
 * commented, `2.50` or not — because people and their agents write all of
 * those, and an export must not touch what nobody edited. Comments survive a
 * real change too.
 */
export function setKey(
  frontmatter: string,
  key: string,
  value: string,
  after?: string
): string {
  const lines = frontmatter.split('\n');
  const at = extentOf(lines, key);
  if (at) {
    const was = splitLine(lines[at.from]);
    if (meaning(was.value) === meaning(value)) return frontmatter;
    const comments = lines.slice(at.from + 1, at.to).filter((l) => /^\s*(#.*)?$/.test(l));
    lines.splice(at.from, at.to - at.from, `${key}: ${value}${was.comment}`, ...comments);
  } else {
    const anchor = after ? extentOf(lines, after) : null;
    lines.splice(anchor ? anchor.to : lines.length, 0, `${key}: ${value}`);
  }
  return lines.join('\n');
}

export function removeKey(frontmatter: string, key: string): string {
  const lines = frontmatter.split('\n');
  const at = extentOf(lines, key);
  if (!at) return frontmatter;
  lines.splice(at.from, at.to - at.from);
  return lines.join('\n');
}

/**
 * Render a string as a YAML scalar, quoting only when it would otherwise be
 * ambiguous. Matches how the existing content is authored: `city: Tokyo` bare,
 * `cityJa: "東京"` quoted, times quoted so `15:00` isn't read as a number.
 */
export function yamlScalar(value: string): string {
  const safe =
    value.length > 0 &&
    value === value.trim() &&
    !/^[-?:,[\]{}#&*!|>'"%@`]/.test(value) &&
    !/:\s|\s#/.test(value) &&
    !/[:#]$/.test(value) &&
    !/^(true|false|null|yes|no|on|off|~)$/i.test(value) &&
    !/^[\d.+-]/.test(value);
  if (safe) return value;
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
