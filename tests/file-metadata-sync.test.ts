/// <reference types="jest" />
import {
  extraPropertiesToJson,
  metadataSignature,
  normalizeTagPaths,
  parseExtraPropertiesBlob,
  resolveTagPath,
  TagPathNode,
} from '../common/fileMetadataSync';

describe('metadataSignature', () => {
  it('is order-insensitive for tag paths and extra properties', () => {
    const a = metadataSignature({
      tagPaths: [['Animals', 'Cat'], ['Night']],
      extraProperties: { Rating: 5, Source: 'web' },
    });
    const b = metadataSignature({
      tagPaths: [['Night'], ['Animals', 'Cat']],
      extraProperties: { Source: 'web', Rating: 5 },
    });
    expect(a).toBe(b);
  });

  it('changes when a tag or property changes, and for the empty snapshot', () => {
    const base = metadataSignature({ tagPaths: [['Cat']], extraProperties: {} });
    expect(metadataSignature({ tagPaths: [], extraProperties: {} })).not.toBe(base);
    expect(metadataSignature({ tagPaths: [['Dog']], extraProperties: {} })).not.toBe(base);
    expect(metadataSignature({ tagPaths: [['Cat']], extraProperties: { Rating: 1 } })).not.toBe(
      base,
    );
  });

  it('distinguishes same leaf name in different branches', () => {
    expect(metadataSignature({ tagPaths: [['Animals', 'Cat']], extraProperties: {} })).not.toBe(
      metadataSignature({ tagPaths: [['Vehicles', 'Cat']], extraProperties: {} }),
    );
  });
});

describe('normalizeTagPaths', () => {
  it('trims, drops empties and de-duplicates', () => {
    expect(
      normalizeTagPaths([[' Animals ', 'Cat'], ['Animals', 'Cat'], [''], [], ['Night', '']]),
    ).toEqual([['Animals', 'Cat'], ['Night']]);
  });
});

describe('extra properties blob', () => {
  it('serializes sorted, empty record as empty string (clears the field)', () => {
    expect(extraPropertiesToJson({})).toBe('');
    expect(extraPropertiesToJson({ B: 2, A: 'x' })).toBe('{"A":"x","B":2}');
  });

  it('distinguishes absent blob from present-but-empty', () => {
    expect(parseExtraPropertiesBlob(undefined)).toBeUndefined();
    expect(parseExtraPropertiesBlob('')).toEqual({});
    expect(parseExtraPropertiesBlob('{}')).toEqual({});
    expect(parseExtraPropertiesBlob('{"Rating":5,"Note":"hi","Bad":[1]}')).toEqual({
      Rating: 5,
      Note: 'hi',
    });
    expect(() => parseExtraPropertiesBlob('not json')).toThrow();
  });
});

interface FakeTag extends TagPathNode {
  name: string;
  aliases: string[];
  subTags: FakeTag[];
}

function fakeTag(name: string, subTags: FakeTag[] = [], aliases: string[] = []): FakeTag {
  return { name, aliases, subTags };
}

describe('resolveTagPath', () => {
  function setup() {
    const animalsCat = fakeTag('Cat');
    const vehiclesCat = fakeTag('Cat');
    const root = fakeTag('Root', [
      fakeTag('Animals', [animalsCat]),
      fakeTag('Vehicles', [vehiclesCat]),
    ]);
    const createChild = async (parent: FakeTag, name: string): Promise<FakeTag> => {
      const tag = fakeTag(name);
      parent.subTags.push(tag);
      return tag;
    };
    return { root, animalsCat, vehiclesCat, createChild };
  }

  it('matches multi-segment paths by position, not leaf name', async () => {
    const { root, animalsCat, vehiclesCat, createChild } = setup();
    await expect(resolveTagPath(root, ['Animals', 'Cat'], createChild)).resolves.toBe(animalsCat);
    await expect(resolveTagPath(root, ['Vehicles', 'Cat'], createChild)).resolves.toBe(vehiclesCat);
  });

  it('creates missing nodes along the path', async () => {
    const { root, createChild } = setup();
    const tag = await resolveTagPath(root, ['Animals', 'Dog', 'Puppy'], createChild);
    expect(tag.name).toBe('Puppy');
    expect(root.subTags[0].subTags.map((t) => t.name)).toEqual(['Cat', 'Dog']);
  });

  it('plain keyword reuses a unique match anywhere in the tree', async () => {
    const root = fakeTag('Root', [fakeTag('Animals', [fakeTag('Cat')])]);
    const createChild = async (parent: FakeTag, name: string): Promise<FakeTag> => {
      const tag = fakeTag(name);
      parent.subTags.push(tag);
      return tag;
    };
    const tag = await resolveTagPath(root, ['Cat'], createChild);
    expect(tag).toBe(root.subTags[0].subTags[0]);
    expect(root.subTags).toHaveLength(1);
  });

  it('plain keyword falls back to root level when ambiguous', async () => {
    const { root, createChild } = setup();
    const tag = await resolveTagPath(root, ['Cat'], createChild);
    expect(root.subTags).toContain(tag);
    expect(root.subTags).toHaveLength(3);
  });

  it('matches aliases within the correct branch', async () => {
    const cat = fakeTag('Cat', [], ['kitty']);
    const root = fakeTag('Root', [fakeTag('Animals', [cat])]);
    const createChild = async (parent: FakeTag, name: string): Promise<FakeTag> => {
      const tag = fakeTag(name);
      parent.subTags.push(tag);
      return tag;
    };
    await expect(resolveTagPath(root, ['Animals', 'kitty'], createChild)).resolves.toBe(cat);
  });
});

import {
  changedStandardFields,
  decodeStandardProperties,
  encodeStandardProperties,
  mergeReadExtraProperties,
  normalizeExtraProperties,
  ratingToPercent,
  splitAuthors,
} from '../common/fileMetadataSync';

describe('standard properties', () => {
  it('normalizes canonical names, drops empty/zero, clamps rating', () => {
    expect(
      normalizeExtraProperties({ title: 'Hi', Rating: 7, Comments: '', Custom: '', Score: 0 }),
    ).toEqual({ Title: 'Hi', Rating: 5, Custom: '', Score: 0 });
    expect(normalizeExtraProperties({ Rating: 0 })).toEqual({});
    expect(normalizeExtraProperties({ Rating: 3.6 })).toEqual({ Rating: 4 });
  });

  it('excludes standard properties from the blob', () => {
    expect(extraPropertiesToJson({ Title: 'Hi', Rating: 4, Custom: 'x' })).toBe('{"Custom":"x"}');
    expect(extraPropertiesToJson({ Title: 'Hi' })).toBe('');
  });

  it('encodes synonymous fields and clears absent values', () => {
    const data = encodeStandardProperties(
      { Title: 'Hi', Rating: 4, Authors: 'Alice; Bob', 'Source URL': 'https://e.com' },
      ['Title', 'Rating', 'Authors', 'Source URL', 'Comments'],
    );
    expect(data['XMP-dc:Title']).toBe('Hi');
    expect(data['XPTitle']).toBe('Hi');
    expect(data['XMP-xmp:Rating']).toBe(4);
    expect(data['EXIF:Rating']).toBe(4);
    expect(data['RatingPercent']).toBe(75);
    expect(data['XMP-dc:Creator']).toEqual(['Alice', 'Bob']);
    expect(data['XPAuthor']).toBe('Alice; Bob');
    expect(data['Artist']).toBe('Alice; Bob');
    expect(data['CreatorWorkURL']).toBe('https://e.com');
    expect(data['XMP-dc:Source']).toBe('https://e.com');
    expect(data['XPComment']).toBe('');
    expect(data['XMP-dc:Description']).toBe('');
    // Comments must never touch ImageDescription (markdown/SD prompt data).
    expect(data).not.toHaveProperty('ImageDescription');
  });

  it('rating percent mapping and clearing', () => {
    expect([1, 2, 3, 4, 5].map(ratingToPercent)).toEqual([1, 25, 50, 75, 99]);
    const cleared = encodeStandardProperties({}, ['Rating']);
    expect(cleared).toEqual({ 'XMP-xmp:Rating': '', 'EXIF:Rating': '', RatingPercent: '' });
    expect(encodeStandardProperties({ Rating: 0 }, ['Rating'])['XMP-xmp:Rating']).toBe('');
  });

  it('splits authors on semicolons', () => {
    expect(splitAuthors(' Alice;Bob ; ; Carol ')).toEqual(['Alice', 'Bob', 'Carol']);
    expect(splitAuthors('')).toEqual([]);
  });

  it('decodes with XMP priority, lang-alt and creator list join', () => {
    expect(
      decodeStandardProperties({
        'XMP-dc:Title-fr': 'Titre',
        'XMP-dc:Title-en': 'English',
        'IFD0:XPTitle': 'XP Title',
        'IFD0:XPSubject': 'Subj',
        'XMP-xmp:Rating': 5,
        'IFD0:Rating': 3,
        'XMP-dc:Description-x-default': 'desc',
        'IFD0:XPComment': 'xp comment',
        'XMP-dc:Creator': ['Alice', 'Bob'],
        'XMP-dc:Rights': '(c) me',
        'XMP-iptcCore:CreatorWorkURL': 'https://e.com',
      }),
    ).toEqual({
      Title: 'English',
      Subject: 'Subj',
      Rating: 5,
      Comments: 'desc',
      Authors: 'Alice; Bob',
      Copyright: '(c) me',
      'Source URL': 'https://e.com',
    });
  });

  it('decodes XP/EXIF fallbacks and RatingPercent', () => {
    expect(
      decodeStandardProperties({
        'IFD0:XPTitle': 'XP Title',
        'XMP-photoshop:Headline': 'Headline subj',
        'XMP-microsoft:RatingPercent': 1,
        'IFD0:XPComment': 'only xp',
        'IFD0:XPAuthor': 'Alice',
        'IFD0:Copyright': '(c) xp',
        'XMP-dc:Source': 'https://src.example',
      }),
    ).toEqual({
      Title: 'XP Title',
      Subject: 'Headline subj',
      Rating: 1,
      Comments: 'only xp',
      Authors: 'Alice',
      Copyright: '(c) xp',
      'Source URL': 'https://src.example',
    });
    expect(decodeStandardProperties({ 'XMP-microsoft:RatingPercent': 99 })).toEqual({
      Rating: 5,
    });
    expect(decodeStandardProperties({})).toEqual({});
  });

  it('changed-only diff: no baseline writes nothing, tag-only edit writes nothing', () => {
    expect(changedStandardFields(undefined, { Title: 'Hi' })).toEqual([]);
    expect(changedStandardFields({ Title: 'Hi' }, { Title: 'Hi' })).toEqual([]);
    expect(changedStandardFields({ Title: 'Hi' }, {})).toEqual(['Title']);
    expect(changedStandardFields({}, { Rating: 3 })).toEqual(['Rating']);
    expect(changedStandardFields({ Rating: 3 }, { Rating: 0 })).toEqual(['Rating']);
  });

  it('merge: file standard fields win, absent removes, legacy blob migrates', () => {
    const merged = mergeReadExtraProperties({ Title: 'Old', Custom: 'keep' }, undefined, {
      Rating: 4,
    });
    expect(merged.extraProperties).toEqual({ Custom: 'keep', Rating: 4 });
    expect(merged.migrateStandardFields).toEqual([]);

    const legacy = mergeReadExtraProperties({}, { Title: 'Blob Title', Custom: 'x' }, {});
    expect(legacy.extraProperties).toEqual({ Custom: 'x', Title: 'Blob Title' });
    expect(legacy.migrateStandardFields).toEqual(['Title']);

    const blobClears = mergeReadExtraProperties({ Custom: 'gone', Title: 'Old' }, {}, {});
    expect(blobClears.extraProperties).toEqual({});
  });
});

import { parseStandardDate } from '../common/fileMetadataSync';

describe('standard properties: program name and dates', () => {
  it('parses and normalizes date values, rejects invalid', () => {
    expect(parseStandardDate('2024-01-02 03:04:05')).toBe('2024-01-02 03:04:05');
    expect(parseStandardDate('2024:01:02 03:04:05')).toBe('2024-01-02 03:04:05');
    expect(parseStandardDate('2024-01-02T03:04')).toBe('2024-01-02 03:04:00');
    expect(parseStandardDate('2024-01-02')).toBe('2024-01-02 00:00:00');
    expect(parseStandardDate('2024-01-02T03:04:05+07:00')).toBe('2024-01-02 03:04:05');
    expect(parseStandardDate('2024-13-02 03:04:05')).toBeUndefined();
    expect(parseStandardDate('2024-02-30 03:04:05')).toBeUndefined();
    expect(parseStandardDate('next Tuesday')).toBeUndefined();
    expect(normalizeExtraProperties({ 'date taken': '2024:01:02 03:04:05' })).toEqual({
      'Date taken': '2024-01-02 03:04:05',
    });
  });

  it('encodes program name and dates to synonymous fields', () => {
    const data = encodeStandardProperties(
      {
        'Program name': 'My Program 1.0',
        'Date taken': '2024-01-02 03:04:05',
        'Date acquired': '2025-06-07 08:09:10',
      },
      ['Program name', 'Date taken', 'Date acquired'],
    );
    expect(data['Software']).toBe('My Program 1.0');
    expect(data['XMP-xmp:CreatorTool']).toBe('My Program 1.0');
    expect(data['EXIF:DateTimeOriginal']).toBe('2024:01:02 03:04:05');
    expect(data['XMP-exif:DateTimeOriginal']).toBe('2024-01-02T03:04:05');
    expect(data['XMP-microsoft:DateAcquired']).toBe('2025-06-07T08:09:10');
  });

  it('rejects invalid dates instead of writing garbage, clears absent', () => {
    expect(() => encodeStandardProperties({ 'Date taken': 'garbage' }, ['Date taken'])).toThrow(
      /Invalid Date taken/,
    );
    expect(() =>
      encodeStandardProperties({ 'Date acquired': '2025-15-07 08:09:10' }, ['Date acquired']),
    ).toThrow(/Invalid Date acquired/);
    expect(encodeStandardProperties({}, ['Date taken', 'Date acquired', 'Program name'])).toEqual({
      'EXIF:DateTimeOriginal': '',
      'XMP-exif:DateTimeOriginal': '',
      'XMP-microsoft:DateAcquired': '',
      Software: '',
      'XMP-xmp:CreatorTool': '',
    });
  });

  it('decodes program name (Software priority) and dates normalized', () => {
    expect(
      decodeStandardProperties({
        'IFD0:Software': 'Win Program',
        'XMP-xmp:CreatorTool': 'Other Tool',
        'ExifIFD:DateTimeOriginal': '2024:01:02 03:04:05',
        'XMP-exif:DateTimeOriginal': '2020-01-01T00:00:00',
        'XMP-microsoft:DateAcquired': '2025:06:07 08:09:10',
      }),
    ).toEqual({
      'Program name': 'Win Program',
      'Date taken': '2024-01-02 03:04:05',
      'Date acquired': '2025-06-07 08:09:10',
    });
    expect(decodeStandardProperties({ 'XMP-xmp:CreatorTool': 'Only Tool' })).toEqual({
      'Program name': 'Only Tool',
    });
    expect(decodeStandardProperties({ 'ExifIFD:DateTimeOriginal': '0000:00:00 00:00:00' })).toEqual(
      {},
    );
  });
});
