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
