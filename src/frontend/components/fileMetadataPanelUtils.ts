import type { ExtraPropertyValue } from 'src/api/extraProperty';

/**
 * The fields shown in the File Metadata panel, mirroring Windows Explorer
 * Properties > Details. Source URL syncs with the file but has no Windows
 * row, so it is deliberately not listed here.
 */
export const DESCRIPTION_FIELDS = ['Title', 'Subject', 'Comments'] as const;
export const ORIGIN_FIELDS = [
  'Authors',
  'Date taken',
  'Program name',
  'Date acquired',
  'Copyright',
] as const;

export type PanelFieldName =
  | (typeof DESCRIPTION_FIELDS)[number]
  | (typeof ORIGIN_FIELDS)[number]
  | 'Rating';

export interface MixedValue<T> {
  /** The shared value, or undefined when the selection disagrees. */
  value: T | undefined;
  mixed: boolean;
}

/**
 * Computes the value a field should show for a selection. Absent values
 * (undefined) count as the field's empty value, so "no Title" on one file
 * and an empty Title on another are not mixed, but "no Title" vs "Hello" are.
 */
export function mixedValue<T extends ExtraPropertyValue>(
  values: readonly (T | undefined)[],
  emptyValue: T,
): MixedValue<T> {
  let result: T | undefined;
  for (const raw of values) {
    const value = raw ?? emptyValue;
    if (result === undefined) {
      result = value;
    } else if (result !== value) {
      return { value: undefined, mixed: true };
    }
  }
  return { value: result ?? emptyValue, mixed: false };
}

/** Rating shown as stars: absent/invalid reads as 0, clamped to 0-5. */
export function ratingStars(value: ExtraPropertyValue | undefined): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) {
    return 0;
  }
  return Math.min(5, Math.max(0, Math.round(num)));
}
