import {
  DESCRIPTION_FIELDS,
  ORIGIN_FIELDS,
  mixedValue,
  ratingStars,
} from '../src/frontend/components/fileMetadataPanelUtils';

describe('file metadata panel fields', () => {
  test('mirrors Windows Description/Origin rows, without Source URL', () => {
    expect(DESCRIPTION_FIELDS).toEqual(['Title', 'Subject', 'Comments']);
    expect(ORIGIN_FIELDS).toEqual([
      'Authors',
      'Date taken',
      'Program name',
      'Date acquired',
      'Copyright',
    ]);
  });
});

describe('mixedValue', () => {
  test('single value passes through', () => {
    expect(mixedValue(['Hello'], '')).toEqual({ value: 'Hello', mixed: false });
  });

  test('absent counts as empty, not mixed', () => {
    expect(mixedValue([undefined, ''], '')).toEqual({ value: '', mixed: false });
    expect(mixedValue([undefined, undefined], '')).toEqual({ value: '', mixed: false });
    expect(mixedValue([undefined, 0], 0)).toEqual({ value: 0, mixed: false });
  });

  test('disagreement is mixed', () => {
    expect(mixedValue(['Hello', undefined], '')).toEqual({ value: undefined, mixed: true });
    expect(mixedValue(['Hello', 'World'], '')).toEqual({ value: undefined, mixed: true });
    expect(mixedValue([3, 5], 0)).toEqual({ value: undefined, mixed: true });
  });

  test('agreement across selection is not mixed', () => {
    expect(mixedValue(['Hello', 'Hello', 'Hello'], '')).toEqual({
      value: 'Hello',
      mixed: false,
    });
    expect(mixedValue([], '')).toEqual({ value: '', mixed: false });
  });
});

describe('ratingStars', () => {
  test('clamps and rounds to 0-5, absent/invalid is 0', () => {
    expect(ratingStars(undefined)).toBe(0);
    expect(ratingStars(0)).toBe(0);
    expect(ratingStars(3)).toBe(3);
    expect(ratingStars(4.6)).toBe(5);
    expect(ratingStars(9)).toBe(5);
    expect(ratingStars(-2)).toBe(0);
    expect(ratingStars('4')).toBe(4);
    expect(ratingStars('junk')).toBe(0);
  });
});
