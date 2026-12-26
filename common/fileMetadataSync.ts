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
  const extraProperties = Object.entries(snapshot.extraProperties)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => [name, value]);
  return JSON.stringify({ tagPaths, extraProperties });
}

/** The JSON written to XMP-xmp:ExtraProperties; '' means "no properties". */
export function extraPropertiesToJson(extraProperties: Record<string, ExtraPropertyValue>): string {
  const entries = Object.entries(extraProperties).sort(([a], [b]) => a.localeCompare(b));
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
