import { normalizeBase } from './core';
import { ExtraPropertyValue } from 'src/api/extraProperty';

/**
 * Pure helpers for the "file is source of truth" metadata sync.
 *
 * A snapshot is everything Allusion stores inside a media file itself:
 * the explicit (non-location, non-implied) tag hierarchy paths and the
 * extra-property values (keyed by property name, as in the XMP blob).
 */
export interface FileMetadataSnapshot {
  tagPaths: string[][];
  extraProperties: Record<string, ExtraPropertyValue>;
}

export const EMPTY_METADATA_SNAPSHOT: FileMetadataSnapshot = {
  tagPaths: [],
  extraProperties: {},
};

/** Trims segments, drops empty segments/paths and de-duplicates paths. */
export function normalizeTagPaths(paths: readonly (readonly string[])[]): string[][] {
  const seen = new Set<string>();
  const result: string[][] = [];
  for (const path of paths) {
    const cleaned = path.map((segment) => segment.trim()).filter((segment) => segment.length > 0);
    if (cleaned.length === 0) {
      continue;
    }
    const key = JSON.stringify(cleaned);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
  }
  return result;
}

/**
 * Order-insensitive fingerprint of a snapshot. Used to decide whether the
 * file on disk already matches what the app wants to write (and vice versa),
 * which is also what suppresses watcher loops from our own writes.
 */
export function metadataSignature(snapshot: FileMetadataSnapshot): string {
  const tagPaths = normalizeTagPaths(snapshot.tagPaths)
    .map((path) => JSON.stringify(path))
    .sort();
  const extraProperties = Object.entries(normalizeExtraProperties(snapshot.extraProperties))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => [name, value]);
  return JSON.stringify({ tagPaths, extraProperties });
}

/** The JSON written to XMP-xmp:ExtraProperties; '' means "no properties". */
export function extraPropertiesToJson(extraProperties: Record<string, ExtraPropertyValue>): string {
  // Standard properties live in their own metadata fields, never in the blob.
  const unmapped = Object.fromEntries(
    Object.entries(normalizeExtraProperties(extraProperties)).filter(
      ([name]) => !isStandardExtraProperty(name),
    ),
  );
  const entries = Object.entries(unmapped).sort(([a], [b]) => a.localeCompare(b));
  return entries.length === 0 ? '' : JSON.stringify(Object.fromEntries(entries));
}

/**
 * Parses the XMP-xmp:ExtraProperties blob.
 * Returns undefined when the field is absent from the file (callers should
 * leave extra properties untouched in that case, so a tag-only external
 * edit does not wipe properties), and {} when it is present but empty
 * (callers should clear the properties). Throws on invalid JSON.
 */
export function parseExtraPropertiesBlob(
  raw: string | undefined,
): Record<string, ExtraPropertyValue> | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw.trim() === '') {
    return {};
  }
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('ExtraProperties metadata is not a JSON object');
  }
  const result: Record<string, ExtraPropertyValue> = {};
  for (const [name, value] of Object.entries(parsed)) {
    if (typeof value === 'string' || typeof value === 'number') {
      result[name] = value;
    }
  }
  return result;
}

/** Minimal structural view of a tag-tree node, for path resolution. */
export interface TagPathNode {
  name: string;
  aliases: readonly string[];
  subTags: readonly TagPathNode[];
}

function matchesSegment(node: TagPathNode, normalizedSegment: string): boolean {
  return (
    normalizeBase(node.name) === normalizedSegment ||
    node.aliases.some((alias) => normalizeBase(alias) === normalizedSegment)
  );
}

function findChild<N extends TagPathNode>(parent: N, segment: string): N | undefined {
  const normalized = normalizeBase(segment);
  return parent.subTags.find((child) => matchesSegment(child, normalized)) as N | undefined;
}

function collectMatches<N extends TagPathNode>(node: N, normalized: string, out: N[]): void {
  for (const child of node.subTags as readonly N[]) {
    if (matchesSegment(child, normalized)) {
      out.push(child);
    }
    collectMatches(child, normalized, out);
  }
}

/**
 * Resolves a tag hierarchy path (e.g. ['Animals', 'Cat']) against the tag
 * tree, creating missing nodes via `createChild`.
 *
 * Multi-segment paths are matched strictly by position, so Animals|Cat and
 * Vehicles|Cat stay distinct. A single-segment (plain keyword) path first
 * looks for a unique match anywhere in the tree, so a file tagged with just
 * "Cat" reuses Animals|Cat instead of spawning a duplicate root "Cat";
 * if the name is ambiguous it falls back to a root-level tag.
 */
export async function resolveTagPath<N extends TagPathNode>(
  root: N,
  path: readonly string[],
  createChild: (parent: N, name: string) => Promise<N>,
): Promise<N> {
  const segments = path.map((s) => s.trim()).filter((s) => s.length > 0);
  if (segments.length === 0) {
    throw new Error('Cannot resolve an empty tag path');
  }
  if (segments.length === 1) {
    const matches: N[] = [];
    collectMatches(root, normalizeBase(segments[0]), matches);
    if (matches.length === 1) {
      return matches[0];
    }
    const rootChild = findChild(root, segments[0]);
    return rootChild ?? createChild(root, segments[0]);
  }
  let current = root;
  for (const segment of segments) {
    current = findChild(current, segment) ?? (await createChild(current, segment));
  }
  return current;
}

// ---------------------------------------------------------------------------
// Standard Windows Description properties
//
// These extra properties map to standard metadata fields (the ones Windows
// Explorer shows under Properties > Details > Description) instead of the
// XMP-xmp:ExtraProperties blob. Mapping is by canonical property name
// (case-insensitive): renaming one of these properties in Allusion breaks
// the mapping and it becomes a regular blob property again.
// ---------------------------------------------------------------------------

export interface StandardExtraPropertyDefinition {
  name: string;
  type: 'text' | 'number';
}

export const STANDARD_EXTRA_PROPERTIES: readonly StandardExtraPropertyDefinition[] = [
  { name: 'Title', type: 'text' },
  { name: 'Subject', type: 'text' },
  { name: 'Rating', type: 'number' },
  { name: 'Comments', type: 'text' },
  { name: 'Authors', type: 'text' },
  { name: 'Date taken', type: 'text' },
  { name: 'Program name', type: 'text' },
  { name: 'Date acquired', type: 'text' },
  { name: 'Copyright', type: 'text' },
  { name: 'Source URL', type: 'text' },
];

const STANDARD_BY_NORMALIZED_NAME = new Map(
  STANDARD_EXTRA_PROPERTIES.map((def) => [def.name.toLowerCase(), def]),
);

/** Canonical standard-property name for a property name, if it maps. */
export function standardExtraPropertyName(name: string): string | undefined {
  return STANDARD_BY_NORMALIZED_NAME.get(name.trim().toLowerCase())?.name;
}

export function isStandardExtraProperty(name: string): boolean {
  return standardExtraPropertyName(name) !== undefined;
}

/** Rating is an integer 0-5; 0 means unrated (absent). */
export function normalizeRating(value: ExtraPropertyValue | undefined): number | undefined {
  const num = typeof value === 'string' ? Number(value) : value;
  if (num === undefined || !Number.isFinite(num)) {
    return undefined;
  }
  const clamped = Math.min(5, Math.max(0, Math.round(num)));
  return clamped === 0 ? undefined : clamped;
}

const RATING_PERCENT: Record<number, number> = { 1: 1, 2: 25, 3: 50, 4: 75, 5: 99 };

export function ratingToPercent(rating: number): number {
  return RATING_PERCENT[rating] ?? 0;
}

/**
 * Canonicalizes a snapshot's extra properties: standard names get their
 * canonical casing, empty text / rating 0 standard values are dropped
 * (absent), ratings are clamped/rounded, other text values are stringified.
 * Unmapped properties pass through untouched.
 */
export function normalizeExtraProperties(
  extraProperties: Record<string, ExtraPropertyValue>,
): Record<string, ExtraPropertyValue> {
  const result: Record<string, ExtraPropertyValue> = {};
  for (const [name, value] of Object.entries(extraProperties)) {
    const canonical = standardExtraPropertyName(name);
    if (!canonical) {
      result[name] = value;
    } else if (canonical === 'Rating') {
      const rating = normalizeRating(value);
      if (rating !== undefined) {
        result[canonical] = rating;
      }
    } else {
      const text = String(value).trim();
      if (text !== '') {
        // Valid dates normalize to 'YYYY-MM-DD HH:mm:ss'; invalid values are
        // kept verbatim so encodeStandardProperties can reject them loudly
        // instead of silently clearing the file's date.
        result[canonical] =
          canonical === 'Date taken' || canonical === 'Date acquired'
            ? parseStandardDate(text) ?? text
            : String(value);
      }
    }
  }
  return result;
}

/**
 * Parses a date value into canonical 'YYYY-MM-DD HH:mm:ss' (naive local
 * wall time; any timezone suffix is ignored). Accepts ISO-ish and EXIF
 * 'YYYY:MM:DD HH:MM:SS' forms, with or without seconds/time. Returns
 * undefined for invalid values.
 */
export function parseStandardDate(value: string): string | undefined {
  const match = value
    .trim()
    .match(
      /^(\d{4})[-:](\d{2})[-:](\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/,
    );
  if (!match) {
    return undefined;
  }
  const [, y, mo, d, h = '00', mi = '00', sec = '00'] = match;
  const date = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +sec));
  if (
    date.getUTCFullYear() !== +y ||
    date.getUTCMonth() !== +mo - 1 ||
    date.getUTCDate() !== +d ||
    date.getUTCHours() !== +h ||
    date.getUTCMinutes() !== +mi ||
    date.getUTCSeconds() !== +sec
  ) {
    return undefined;
  }
  return `${y}-${mo}-${d} ${h}:${mi}:${sec}`;
}

function encodeDateField(name: string, value: string): { exif: string; iso: string } {
  if (value === '') {
    return { exif: '', iso: '' };
  }
  const parsed = parseStandardDate(value);
  if (!parsed) {
    throw new Error(
      `Invalid ${name} value "${value}": expected YYYY-MM-DD HH:mm:ss. Nothing was written.`,
    );
  }
  return {
    exif: parsed.replace(/-/g, ':'),
    iso: parsed.replace(' ', 'T'),
  };
}

/** Splits an Authors value ('Alice; Bob') into individual creators. */
export function splitAuthors(value: string): string[] {
  return value
    .split(';')
    .map((author) => author.trim())
    .filter((author) => author.length > 0);
}

export type StandardMetadata = Record<string, string | number | string[]>;

/**
 * Encodes the given standard properties (by canonical name) into ExifTool
 * field assignments. Absent/empty values encode as '' (delete the field).
 * Synonymous fields are written so Windows Explorer, Adobe tools and
 * generic XMP readers all see the value; formats that cannot hold a field
 * silently drop it in ExifTool.
 */
export function encodeStandardProperties(
  extraProperties: Record<string, ExtraPropertyValue>,
  fields: readonly string[],
): StandardMetadata {
  const values = normalizeExtraProperties(extraProperties);
  const text = (name: string): string => {
    const value = values[name];
    return value === undefined ? '' : String(value);
  };
  const data: StandardMetadata = {};
  for (const field of fields) {
    switch (field) {
      case 'Title':
        data['XMP-dc:Title'] = text('Title');
        data['XPTitle'] = text('Title');
        break;
      case 'Subject':
        // XPSubject is the Windows Description > Subject field, but
        // MP4/GIF cannot hold XP fields. photoshop:Headline is written as
        // the XMP persistence synonym so the value survives in those
        // formats (Adobe tools show it as Headline); XPSubject wins on read.
        data['XPSubject'] = text('Subject');
        data['XMP-photoshop:Headline'] = text('Subject');
        break;
      case 'Rating': {
        const rating = normalizeRating(values['Rating']);
        data['XMP-xmp:Rating'] = rating ?? '';
        data['EXIF:Rating'] = rating ?? '';
        data['RatingPercent'] = rating ? ratingToPercent(rating) : '';
        break;
      }
      case 'Comments':
        // Deliberately NOT ImageDescription: Allusion's File Info panel
        // edits ImageDescription as a markdown Description (often SD
        // prompt data). Syncing Comments into it would silently clobber
        // that. Windows Comments reads XPComment / dc:Description.
        data['XPComment'] = text('Comments');
        data['XMP-dc:Description'] = text('Comments');
        break;
      case 'Authors': {
        const authors = splitAuthors(text('Authors'));
        data['XMP-dc:Creator'] = authors.length > 0 ? authors : '';
        data['XPAuthor'] = authors.join('; ');
        data['Artist'] = authors.join('; ');
        break;
      }
      case 'Date taken': {
        const date = encodeDateField('Date taken', text('Date taken'));
        data['EXIF:DateTimeOriginal'] = date.exif;
        data['XMP-exif:DateTimeOriginal'] = date.iso;
        break;
      }
      case 'Program name':
        // Software is what Windows shows as Program name and what the
        // File Info panel edits as Creation Software; CreatorTool is the
        // XMP synonym. Both are written so the two editors stay consistent.
        data['Software'] = text('Program name');
        data['XMP-xmp:CreatorTool'] = text('Program name');
        break;
      case 'Date acquired': {
        const date = encodeDateField('Date acquired', text('Date acquired'));
        // ExifTool group for MicrosoftPhoto:DateAcquired. Windows only
        // surfaces it in Explorer for JPEG/TIFF, but the value embeds in
        // any XMP-capable format.
        data['XMP-microsoft:DateAcquired'] = date.iso;
        break;
      }
      case 'Copyright':
        data['XMP-dc:Rights'] = text('Copyright');
        data['Copyright'] = text('Copyright');
        break;
      case 'Source URL':
        // CreatorWorkURL is what the clipper writes and File Info shows as
        // Creator URL. Explorer has no Source URL row for images; the
        // value still lives in the file and in Allusion. dc:Source is the
        // generic XMP synonym.
        data['CreatorWorkURL'] = text('Source URL');
        data['XMP-dc:Source'] = text('Source URL');
        break;
      default:
        break;
    }
  }
  return data;
}

/** ExifTool tags to request (with -G1 group names) for standard properties. */
export const STANDARD_METADATA_READ_TAGS: readonly string[] = [
  'XMP-dc:Title',
  'XMP-dc:Title-*',
  'XPTitle',
  'XPSubject',
  'XMP-photoshop:Headline',
  'XMP-xmp:Rating',
  'EXIF:Rating',
  'RatingPercent',
  'XPComment',
  'XMP-dc:Description',
  'XMP-dc:Description-*',
  'XMP-dc:Creator',
  'XPAuthor',
  'Artist',
  'XMP-dc:Rights',
  'XMP-dc:Rights-*',
  'Copyright',
  'CreatorWorkURL',
  'XMP-dc:Source',
  'Software',
  'CreatorTool',
  'DateTimeOriginal',
  'DateAcquired',
];

function entryText(entry: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = entry[key];
    if (value !== undefined && value !== null && String(value) !== '') {
      return String(value);
    }
  }
  return undefined;
}

/** Lang-alt value: x-default first, then en, then any language present. */
function entryLangAlt(entry: Record<string, unknown>, baseKey: string): string | undefined {
  const direct = entryText(entry, baseKey, `${baseKey}-x-default`, `${baseKey}-en`);
  if (direct !== undefined) {
    return direct;
  }
  for (const [key, value] of Object.entries(entry)) {
    if (key.startsWith(`${baseKey}-`) && value !== undefined && String(value) !== '') {
      return String(value);
    }
  }
  return undefined;
}

/**
 * Decodes standard properties from a -G1-grouped ExifTool entry.
 * Priority: XMP first, then XP/EXIF synonyms. Only present, non-empty
 * values are returned; absence means the file has no value.
 */
export function decodeStandardProperties(
  entry: Record<string, unknown>,
): Record<string, ExtraPropertyValue> {
  const result: Record<string, ExtraPropertyValue> = {};

  const title = entryLangAlt(entry, 'XMP-dc:Title') ?? entryText(entry, 'IFD0:XPTitle');
  if (title !== undefined) {
    result['Title'] = title;
  }
  const subject = entryText(entry, 'IFD0:XPSubject', 'XMP-photoshop:Headline');
  if (subject !== undefined) {
    result['Subject'] = subject;
  }
  const percentRaw = entry['XMP-microsoft:RatingPercent'] ?? entry['ItemList:RatingPercent'];
  const ratingRaw = entry['XMP-xmp:Rating'] ?? entry['IFD0:Rating'] ?? percentRaw;
  if (ratingRaw !== undefined) {
    const isPercent = entry['XMP-xmp:Rating'] === undefined && entry['IFD0:Rating'] === undefined;
    const percent = Number(ratingRaw);
    const fromPercent =
      percent <= 0
        ? 0
        : percent <= 12
        ? 1
        : percent <= 37
        ? 2
        : percent <= 62
        ? 3
        : percent <= 87
        ? 4
        : 5;
    const rating = normalizeRating(isPercent ? fromPercent : (ratingRaw as ExtraPropertyValue));
    if (rating !== undefined) {
      result['Rating'] = rating;
    }
  }
  const comments = entryLangAlt(entry, 'XMP-dc:Description') ?? entryText(entry, 'IFD0:XPComment');
  if (comments !== undefined) {
    result['Comments'] = comments;
  }
  const creator = entry['XMP-dc:Creator'];
  const authors = Array.isArray(creator)
    ? creator
        .map(String)
        .filter((a) => a !== '')
        .join('; ')
    : entryText(
        entry,
        'XMP-dc:Creator',
        'IFD0:XPAuthor',
        'IFD0:Artist',
        'XMP-tiff:Artist',
        'ItemList:Artist',
      );
  if (authors) {
    result['Authors'] = authors;
  }
  const copyright =
    entryLangAlt(entry, 'XMP-dc:Rights') ??
    entryText(entry, 'IFD0:Copyright', 'XMP-tiff:Copyright', 'ItemList:Copyright');
  if (copyright !== undefined) {
    result['Copyright'] = copyright;
  }
  // Software first: it is what Windows Program name and Allusion's File
  // Info Creation Software editor use; CreatorTool is the fallback.
  const programName = entryText(
    entry,
    'IFD0:Software',
    'PNG:Software',
    'XMP-tiff:Software',
    'XMP-xmp:CreatorTool',
  );
  if (programName !== undefined) {
    result['Program name'] = programName;
  }
  // EXIF first: Windows Date taken is DateTimeOriginal.
  const dateTakenRaw = entryText(
    entry,
    'ExifIFD:DateTimeOriginal',
    'IFD0:DateTimeOriginal',
    'XMP-exif:DateTimeOriginal',
  );
  const dateTaken = dateTakenRaw ? parseStandardDate(dateTakenRaw) : undefined;
  if (dateTaken !== undefined) {
    result['Date taken'] = dateTaken;
  }
  const dateAcquiredRaw = entryText(entry, 'XMP-microsoft:DateAcquired');
  const dateAcquired = dateAcquiredRaw ? parseStandardDate(dateAcquiredRaw) : undefined;
  if (dateAcquired !== undefined) {
    result['Date acquired'] = dateAcquired;
  }
  const sourceUrl = entryText(
    entry,
    'XMP-iptcCore:CreatorWorkURL',
    'CreatorWorkURL',
    'XMP-dc:Source',
  );
  if (sourceUrl !== undefined) {
    result['Source URL'] = sourceUrl;
  }
  return result;
}

/**
 * Standard fields whose value differs between the last synced snapshot and
 * the next one. With no baseline (undefined) nothing is reported: the file
 * may hold externally-set values we have not imported, and a tag-only edit
 * must not clear them.
 */
export function changedStandardFields(
  baseline: Record<string, ExtraPropertyValue> | undefined,
  next: Record<string, ExtraPropertyValue>,
): string[] {
  if (!baseline) {
    return [];
  }
  const before = normalizeExtraProperties(baseline);
  const after = normalizeExtraProperties(next);
  return STANDARD_EXTRA_PROPERTIES.map((def) => def.name).filter(
    (name) => before[name] !== after[name],
  );
}

/**
 * Merges read-back state into the desired extra properties for file-wins
 * sync: standard properties come from the file's standard fields (absent =
 * removed), falling back to mapped values in a legacy blob written before
 * standard mapping existed; unmapped properties come from the blob, or
 * stay as-is when the blob is absent.
 * Returns the merged record plus standard fields that only exist in the
 * legacy blob and should be migrated into standard fields on next write.
 */
export function mergeReadExtraProperties(
  current: Record<string, ExtraPropertyValue>,
  blob: Record<string, ExtraPropertyValue> | undefined,
  standard: Record<string, ExtraPropertyValue>,
): { extraProperties: Record<string, ExtraPropertyValue>; migrateStandardFields: string[] } {
  const normalizedCurrent = normalizeExtraProperties(current);
  const normalizedBlob = blob ? normalizeExtraProperties(blob) : undefined;
  const result: Record<string, ExtraPropertyValue> = {};
  // Unmapped: blob wins when present, otherwise keep current.
  const unmappedSource = normalizedBlob ?? normalizedCurrent;
  for (const [name, value] of Object.entries(unmappedSource)) {
    if (!isStandardExtraProperty(name)) {
      result[name] = value;
    }
  }
  const migrateStandardFields: string[] = [];
  for (const def of STANDARD_EXTRA_PROPERTIES) {
    if (standard[def.name] !== undefined) {
      result[def.name] = standard[def.name];
    } else if (normalizedBlob?.[def.name] !== undefined) {
      result[def.name] = normalizedBlob[def.name];
      migrateStandardFields.push(def.name);
    }
  }
  return { extraProperties: result, migrateStandardFields };
}
