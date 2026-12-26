/// <reference types="jest" />
import * as fs from 'fs';
import * as fse from 'fs-extra';
import exiftool from 'node-exiftool';
import ExifIO from '../common/ExifIO';

jest.mock('node-exiftool', () => {
  let capturedContents: Record<string, string[]> = {};

  const writeMetadata = jest.fn(async (_file: string, data: Record<string, any>) => {
    capturedContents = {};
    for (const [key, value] of Object.entries(data)) {
      // ExifTool reads these values from temporary files; capture them before cleanup
      if (key.endsWith('<')) {
        const paths = Array.isArray(value) ? value : [value];
        capturedContents[key.replace(/<$/, '')] = paths.map((p: string) =>
          fs.readFileSync(p, 'utf8'),
        );
      }
    }
    return { data: null, error: '1 image files updated' };
  });

  const readMetadata = jest.fn();
  return {
    __esModule: true,
    default: {
      ExiftoolProcess: jest.fn().mockImplementation(() => ({
        writeMetadata,
        readMetadata,
        _open: false,
      })),
      writeMetadataMock: writeMetadata,
      readMetadataMock: readMetadata,
      getCapturedContents: () => capturedContents,
    },
  };
});

const writeMetadata = (exiftool as any).writeMetadataMock as jest.Mock;
const readMetadata = (exiftool as any).readMetadataMock as jest.Mock;
const getCapturedContents = (exiftool as any).getCapturedContents as () => Record<string, string[]>;

describe('ExifIO safe metadata writes', () => {
  beforeEach(() => {
    writeMetadata.mockClear();
    readMetadata.mockClear();
  });

  it('writes markdown tags and extra properties through temporary files when needed', async () => {
    const exifIO = new ExifIO();
    const markdownValue = '{"Notes":"## Título 🚀\n**bold**"}';
    const tagWithNewline = 'Tag\nwith line break';

    await exifIO.writeTags('/tmp/photo.jpg', [[tagWithNewline]], markdownValue);

    expect(writeMetadata).toHaveBeenCalledTimes(1);
    const [filepath, data, args] = writeMetadata.mock.calls[0];
    expect(filepath).toBe('/tmp/photo.jpg');
    expect(args).toContain('charset exif=utf8');

    expect(data['XMP-xmp:ExtraProperties<']).toBeDefined();
    expect(data['HierarchicalSubject<']).toHaveLength(1);
    expect(data['Subject<']).toHaveLength(1);
    expect(data['Keywords<']).toHaveLength(1);

    const contents = getCapturedContents();
    expect(contents['XMP-xmp:ExtraProperties']).toEqual([markdownValue]);
    expect(contents['HierarchicalSubject']).toEqual([tagWithNewline]);

    const tempPaths = [data['XMP-xmp:ExtraProperties<'], ...data['HierarchicalSubject<']];
    await Promise.all(tempPaths.map((p: string) => expect(fse.pathExists(p)).resolves.toBe(false)));
  });

  it('removes temporary files when exiftool fails', async () => {
    writeMetadata.mockRejectedValueOnce(new Error('exiftool failed'));
    const exifIO = new ExifIO();

    await expect(
      exifIO.writeData('/tmp/photo.jpg', { ImageDescription: 'line 1\nline 2' }),
    ).rejects.toThrow('exiftool failed');

    const tempPath = writeMetadata.mock.calls[0][1]['ImageDescription<'];
    await expect(fse.pathExists(tempPath)).resolves.toBe(false);
  });

  it('exports extra properties even when a file has no tags', async () => {
    const exifIO = new ExifIO();

    await exifIO.writeTags('/tmp/photo.jpg', [], '{"Rating":5}');

    expect(writeMetadata).toHaveBeenCalledTimes(1);
    expect(writeMetadata.mock.calls[0][1]['XMP-xmp:ExtraProperties']).toBe('{"Rating":5}');
  });

  it('clears all fields when tags and extra properties are empty', async () => {
    // Removing a file's last tag must clear the embedded fields; an empty
    // array would encode to no ExifTool argument and leave stale values.
    const exifIO = new ExifIO();

    await exifIO.writeTags('/tmp/photo.jpg', [], '');

    expect(writeMetadata).toHaveBeenCalledTimes(1);
    const data = writeMetadata.mock.calls[0][1];
    expect(data['HierarchicalSubject']).toBe('');
    expect(data['Subject']).toBe('');
    expect(data['Keywords']).toBe('');
    expect(data['XMP-xmp:ExtraProperties']).toBe('');
  });

  it('de-duplicates leaf names in Subject/Keywords across branches', async () => {
    const exifIO = new ExifIO();

    await exifIO.writeTags(
      '/tmp/photo.jpg',
      [
        ['Animals', 'Cat'],
        ['Vehicles', 'Cat'],
      ],
      '',
    );

    const data = writeMetadata.mock.calls[0][1];
    expect(data['HierarchicalSubject']).toEqual(['Animals|Cat', 'Vehicles|Cat']);
    expect(data['Subject']).toEqual(['Cat']);
    expect(data['Keywords']).toEqual(['Cat']);
  });

  it('parses hierarchies with trimming, de-duplication and plain-tag filtering', () => {
    const hierarchies = ExifIO.convertMetadataToHierarchy(
      {
        HierarchicalSubject: [' Animals | Cat ', 'Animals|Cat', 'Vehicles|Cat'],
        Subject: ['Cat', 'Night'],
        Keywords: 'Night',
      } as any,
      '|',
    );
    expect(hierarchies).toEqual([['Animals', 'Cat'], ['Vehicles', 'Cat'], ['Night']]);
  });

  it('keeps the safe-write behaviour for arbitrary metadata written by writeData', async () => {
    const exifIO = new ExifIO();

    await exifIO.writeData('/tmp/photo.jpg', { ImageDescription: 'line 1\nline 2' });

    expect(writeMetadata).toHaveBeenCalledTimes(1);
    expect(getCapturedContents()['ImageDescription']).toEqual(['line 1\nline 2']);
  });
});

describe('ExifIO standard properties', () => {
  beforeEach(() => {
    writeMetadata.mockClear();
    readMetadata.mockClear();
  });

  it('passes standard metadata through writeTags', async () => {
    const exifIO = new ExifIO();
    await exifIO.writeTags('/tmp/photo.jpg', [['Cat']], '{"Custom":"x"}', {
      'XMP-dc:Title': 'Hi',
      XPTitle: 'Hi',
      'XMP-xmp:Rating': 4,
    });
    const data = writeMetadata.mock.calls[0][1];
    expect(data['XMP-dc:Title']).toBe('Hi');
    expect(data['XPTitle']).toBe('Hi');
    expect(data['XMP-xmp:Rating']).toBe(4);
    expect(data['XMP-xmp:ExtraProperties']).toBe('{"Custom":"x"}');
  });

  it('reads tags, blob and standard properties from a grouped entry', async () => {
    readMetadata.mockResolvedValueOnce({
      error: null,
      data: [
        {
          'XMP-lr:HierarchicalSubject': ['Animals|Cat'],
          'XMP-dc:Subject': ['Cat'],
          'IPTC:Keywords': ['Cat'],
          'XMP-xmp:ExtraProperties': '{"Custom":"x"}',
          'XMP-dc:Title': 'Hi',
          'IFD0:Rating': 3,
          'XMP-dc:Creator': ['Alice', 'Bob'],
        },
      ],
    });
    const exifIO = new ExifIO();
    const read = await exifIO.readTagsAndExtraProperties('/tmp/photo.jpg');
    expect(read.tagHierarchies).toEqual([['Animals', 'Cat']]);
    expect(read.extraPropertiesRaw).toBe('{"Custom":"x"}');
    expect(read.standardProperties).toEqual({ Title: 'Hi', Rating: 3, Authors: 'Alice; Bob' });
    expect(readMetadata.mock.calls[0][1]).toContain('G1');
  });
});
