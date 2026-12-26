import React from 'react';
import FileMetadataPanel from '../../components/FileMetadataPanel';

interface InspectorProps {
  /** Presence is driven by the dock layout instead of the legacy UiStore flags. */
  dockMode?: boolean;
}

/**
 * Legacy host name kept for the dock registry, slide mode and layout
 * switcher; the content is the single File Metadata panel.
 */
const Inspector = ({ dockMode = false }: InspectorProps) => (
  <FileMetadataPanel dockMode={dockMode} />
);

export default Inspector;
