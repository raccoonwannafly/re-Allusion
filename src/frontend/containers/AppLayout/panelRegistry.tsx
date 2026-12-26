import { observer } from 'mobx-react-lite';
import React from 'react';

import ContentView from '../ContentView';
import Inspector from '../Inspector';
import LocationsPanel from '../Panels/LocationsPanel';
import SavedSearchesPanel from '../Panels/SavedSearchesPanel';
import TagsPanel from '../Panels/TagsPanel';
import { useStore } from '../../contexts/StoreContext';
import type { PanelId } from './panelIds';

/** Keep the hierarchy preference when a tree panel moves. */
const DockTreePanel = observer(({ children }: { children: React.ReactNode }) => {
  const { uiStore } = useStore();
  return (
    <div
      className={`dock-tree-panel ${
        uiStore.showTreeConnectorLines ? 'show-hierarchy-connector' : ''
      }`}
    >
      {children}
    </div>
  );
});

/** Tree panels keep their controls while the dock tab owns the title. */
function dockTreePanel(
  Panel: React.ComponentType<{ dockMode?: boolean }>,
  displayName: string,
): React.ComponentType {
  const View = () => (
    <DockTreePanel>
      <Panel dockMode />
    </DockTreePanel>
  );
  View.displayName = displayName;
  return View;
}

// Main Gallery View
const DockContentView = () => (
  <main id="main">
    <ContentView dockMode />
  </main>
);

/** Components are registered once; the layout determines which instances are mounted. */
export const PANEL_REGISTRY: Record<PanelId, React.ComponentType> = {
  content: DockContentView,
  locations: dockTreePanel(LocationsPanel, 'DockLocationsPanel'),
  tags: dockTreePanel(TagsPanel, 'DockTagsPanel'),
  'saved-searches': dockTreePanel(SavedSearchesPanel, 'DockSavedSearchesPanel'),
  // The single right-side panel: File Metadata (see panelIds).
  inspector: () => <Inspector dockMode />,
};
