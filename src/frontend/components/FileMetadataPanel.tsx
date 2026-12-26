import React, { useCallback, useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';

import { formatDateTime, humanFileSize } from 'common/fmt';
import { ExtraPropertyType, type ExtraPropertyValue } from 'src/api/extraProperty';
import { useStore } from '../contexts/StoreContext';
import type { ClientExtraProperty } from '../entities/ExtraProperty';
import type { ClientFile } from '../entities/File';
import { useGalleryInputKeydownHandler } from '../hooks/useHandleInputKeydown';
import { FileTagsEditor } from './FileTagsEditor';
import {
  DESCRIPTION_FIELDS,
  ORIGIN_FIELDS,
  mixedValue,
  ratingStars,
  type PanelFieldName,
} from './fileMetadataPanelUtils';

const FILE_INFO_COLLAPSED_KEY = 'file-metadata-file-info-collapsed';

interface FileMetadataPanelProps {
  /** Presence is driven by the dock layout instead of the legacy UiStore flags. */
  dockMode?: boolean;
}

/**
 * The one right-side panel: a literal mirror of Windows Explorer
 * Properties > Details (Description + Origin), editing the standard
 * properties that sync with the file. Tags edit inline; custom extra
 * properties and Source URL keep syncing in the background with no editor.
 */
const FileMetadataPanel = observer(({ dockMode = false }: FileMetadataPanelProps) => {
  const { uiStore, fileStore, extraPropertyStore, layoutStore } = useStore();
  const [isFileInfoCollapsed, setIsFileInfoCollapsed] = useState(
    () => localStorage.getItem(FILE_INFO_COLLAPSED_KEY) !== 'false',
  );
  useEffect(() => {
    localStorage.setItem(FILE_INFO_COLLAPSED_KEY, String(isFileInfoCollapsed));
  }, [isFileInfoCollapsed]);

  // The panel's fields are the predefined standard properties; make sure the
  // definitions exist even when file sync is currently off.
  useEffect(() => {
    if (extraPropertyStore.isInitialized) {
      void extraPropertyStore.ensureStandardExtraProperties();
    }
  }, [extraPropertyStore, extraPropertyStore.isInitialized]);

  if (!dockMode && !layoutStore.isPanelOpen('inspector')) {
    return (
      <aside id="inspector" className="inspector">
        <section style={{ overflow: 'hidden' }}>
          <header>
            <h2>No image selected</h2>
          </header>
        </section>
      </aside>
    );
  }

  const files = Array.from(uiStore.fileSelection);
  const focused = uiStore.focusedFile;
  const syncEnabled = fileStore.isFileMetadataSyncEnabled;
  const unsynced = fileStore.unsyncedMetadataCount;

  const resolveProperty = (name: PanelFieldName): ClientExtraProperty | undefined => {
    const type = name === 'Rating' ? ExtraPropertyType.number : ExtraPropertyType.text;
    return (
      extraPropertyStore.getByNameAndType(name, type) ??
      extraPropertyStore.extraPropertiesList.find(
        (prop) => prop.name.trim().toLowerCase() === name.toLowerCase(),
      )
    );
  };

  const commit = async (name: PanelFieldName, value: ExtraPropertyValue) => {
    let property = resolveProperty(name);
    if (!property) {
      await extraPropertyStore.ensureStandardExtraProperties();
      property = resolveProperty(name);
    }
    if (property && files.length > 0) {
      // Reuses the existing bulk path: single file applies immediately,
      // multi-file asks before overwriting every selected file.
      uiStore.openExtraPropertyOverwrite(files, property, value);
    }
  };

  const fieldState = (name: PanelFieldName) => {
    const property = resolveProperty(name);
    const values = files.map((file) => (property ? file.extraProperties.get(property) : undefined));
    return property?.type === ExtraPropertyType.number || name === 'Rating'
      ? mixedValue<number>(
          values.map((v) => (v === undefined ? undefined : ratingStars(v))),
          0,
        )
      : mixedValue<string>(
          values.map((v) => (v === undefined ? undefined : String(v))),
          '',
        );
  };

  const textField = (name: PanelFieldName, multiline = false) => {
    const state = fieldState(name);
    return (
      <MetadataTextField
        key={name}
        label={name}
        value={state.mixed ? '' : String(state.value ?? '')}
        mixed={state.mixed}
        multiline={multiline}
        placeholder={
          name === 'Date taken' || name === 'Date acquired' ? 'YYYY-MM-DD HH:mm:ss' : undefined
        }
        disabled={files.length === 0}
        onCommit={(value) => void commit(name, value)}
      />
    );
  };

  const rating = fieldState('Rating');

  return (
    <aside id="inspector" className="inspector file-metadata-panel">
      <header className="file-metadata-header">
        <h2>File Metadata</h2>
        <span className={`file-metadata-sync-state${unsynced > 0 ? ' is-unsynced' : ''}`}>
          {!syncEnabled
            ? 'File sync off'
            : unsynced > 0
            ? `⚠ ${unsynced} file(s) unsynced`
            : '✓ Saved to file'}
        </span>
      </header>

      {files.length === 0 ? (
        <p className="file-metadata-empty">No file selected</p>
      ) : (
        <>
          {files.length > 1 && (
            <p className="file-metadata-selection">{files.length} files selected</p>
          )}
          <section>
            <h3>Description</h3>
            <div className="file-metadata-grid">
              {textField(DESCRIPTION_FIELDS[0])}
              {textField(DESCRIPTION_FIELDS[1])}
              <div className="file-metadata-row">
                <span className="file-metadata-label">Rating</span>
                <RatingStars
                  value={rating.mixed ? undefined : Number(rating.value ?? 0)}
                  onCommit={(value) => void commit('Rating', value)}
                />
              </div>
              <div className="file-metadata-row">
                <span className="file-metadata-label">Tags</span>
                <div className="file-metadata-tags">
                  <FileTagsEditor compact />
                </div>
              </div>
              {textField(DESCRIPTION_FIELDS[2], true)}
            </div>
          </section>
          <section>
            <h3>Origin</h3>
            <div className="file-metadata-grid">{ORIGIN_FIELDS.map((name) => textField(name))}</div>
          </section>
        </>
      )}

      {focused && (
        <section className="file-metadata-file-info">
          <h3>
            <button
              type="button"
              className="inspector-section-toggle"
              aria-expanded={!isFileInfoCollapsed}
              onClick={() => setIsFileInfoCollapsed((collapsed) => !collapsed)}
            >
              <span aria-hidden="true">{isFileInfoCollapsed ? '▸' : '▾'}</span> File info
            </button>
          </h3>
          {!isFileInfoCollapsed && <FileInfoRows file={focused} />}
        </section>
      )}
    </aside>
  );
});

export default FileMetadataPanel;

const FileInfoRows = ({ file }: { file: ClientFile }) => (
  <div className="file-info-grid">
    {(
      [
        ['Filename', file.name],
        ['Type', file.extension.toUpperCase()],
        ['Dimensions', `${file.width || '?'} x ${file.height || '?'}`],
        ['Size', humanFileSize(file.size)],
        ['Modified', formatDateTime(file.dateModified)],
        ['Added', formatDateTime(file.dateAdded)],
        ['Path', file.absolutePath],
      ] as const
    ).map(([label, value]) => (
      <div className="file-info-row" key={label}>
        <span className="file-info-name">{label}</span>
        <span className="file-info-value">{value}</span>
      </div>
    ))}
  </div>
);

interface MetadataTextFieldProps {
  label: string;
  value: string;
  mixed: boolean;
  multiline?: boolean;
  placeholder?: string;
  disabled?: boolean;
  onCommit: (value: string) => void;
}

/**
 * Local editing state, committed on blur/Enter (Escape reverts), so typing
 * never spams the multi-file overwrite confirmation. External changes to the
 * value are picked up while the field is not being edited.
 */
const MetadataTextField = ({
  label,
  value,
  mixed,
  multiline = false,
  placeholder,
  disabled = false,
  onCommit,
}: MetadataTextFieldProps) => {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const handleGalleryKeyDown = useGalleryInputKeydownHandler();

  useEffect(() => {
    if (!editing) {
      setDraft(value);
    }
  }, [value, editing]);

  const commitDraft = useCallback(() => {
    setEditing(false);
    if (mixed ? draft !== '' : draft !== value) {
      onCommit(draft);
    }
  }, [draft, mixed, onCommit, value]);

  const commonProps = {
    value: draft,
    disabled,
    placeholder: mixed ? 'Mixed values' : placeholder,
    'aria-label': label,
    className: 'input',
    onFocus: () => setEditing(true),
    onBlur: commitDraft,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setDraft(e.target.value),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      handleGalleryKeyDown(e);
      if (e.key === 'Escape') {
        setDraft(value);
        setEditing(false);
        e.currentTarget.blur();
      } else if (e.key === 'Enter' && !multiline) {
        e.currentTarget.blur();
      }
    },
  };

  return (
    <label className="file-metadata-row">
      <span className="file-metadata-label">{label}</span>
      {multiline ? <textarea {...commonProps} rows={3} /> : <input {...commonProps} type="text" />}
    </label>
  );
};

interface RatingStarsProps {
  /** Undefined renders the mixed state (no stars filled). */
  value: number | undefined;
  onCommit: (value: number) => void;
}

const RatingStars = ({ value, onCommit }: RatingStarsProps) => (
  <span className="file-metadata-rating" role="radiogroup" aria-label="Rating">
    {[1, 2, 3, 4, 5].map((star) => (
      <button
        key={star}
        type="button"
        role="radio"
        aria-checked={value === star}
        aria-label={`${star} star${star > 1 ? 's' : ''}`}
        className={value !== undefined && star <= value ? 'is-filled' : ''}
        // Clicking the current rating clears it (0 = unrated, absent in file).
        onClick={() => onCommit(value === star ? 0 : star)}
      >
        {value !== undefined && star <= value ? '★' : '☆'}
      </button>
    ))}
    {value === undefined && <span className="file-metadata-mixed">Mixed</span>}
  </span>
);
