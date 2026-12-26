import { ID } from './id';

export enum ExtraPropertyType {
  text = 'text',
  number = 'number',
  //timestamp = 'timestamp',
}

//ToDo: Only support number and string for now, more types could be added in the future.
export type ExtraPropertyValue = number | string;

export type ExtraProperties = { [id: ID]: ExtraPropertyValue };

// Standard properties (Title, Subject, Rating, Comments, Authors, Date taken,
// Program name, Date acquired, Copyright, Source URL; see STANDARD_EXTRA_PROPERTIES in common/fileMetadataSync.ts) map
// by canonical name to standard metadata fields. All other extraProperties are
// written to a custom XMP tag: 'XMP-xmp:ExtraProperties', which stores a
// stringified object representing each extraProperty and its value.
// ToDo: an "exifTag" column would make the mapping rename-proof; name-based
// mapping is the minimal version (renaming a standard property unmaps it).
export type ExtraPropertyDTO = {
  id: ID;
  type: ExtraPropertyType;
  name: string;
  dateAdded: Date;
};

export function detectExtraPropertyType(value: any): ExtraPropertyType | undefined {
  switch (typeof value) {
    case 'string':
      return ExtraPropertyType.text;
    case 'number':
      return ExtraPropertyType.number;
    default:
      return undefined;
  }
}

export function getExtraPropertyDefaultValue(type: ExtraPropertyType): ExtraPropertyValue {
  switch (type) {
    case ExtraPropertyType.number:
      return 0;
    case ExtraPropertyType.text:
      return '';
    default:
      throw new Error(`Unsupported type: ${type}`);
  }
}
