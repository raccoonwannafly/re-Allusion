/**
 * Panel catalog: stable ids, capabilities and presentation metadata for every
 * pane the dock engine can host.
 *
 * The ids are persisted in the layout model, so they must never change without a
 * layout migration. `content` is the base panel: it keeps the gallery mounted and
 * cannot be floated, closed, hidden, tabbed or removed from the dock tree.
 *
 * `inspector` is the single File Metadata panel (Windows Properties > Details
 * mirror). Its id predates that design and is kept so persisted layouts and
 * the inspector toggle keep working; the old Tag Summary / File Tags Editor /
 * Extra File Properties Editor / File Info panel ids were removed and are
 * pruned from persisted layouts on load.
 */
import type { IconSet } from 'widgets/icons';

export const PanelIds = ['content', 'locations', 'tags', 'saved-searches', 'inspector'] as const;

export type PanelId = (typeof PanelIds)[number];

export interface PanelCapabilities {
  /** Base panels stay mounted in the main window and cannot leave the dock tree. */
  isBase: boolean;
  /** Whether the panel can be undocked into a floating panel. */
  canFloat: boolean;
  /** Whether the panel can be closed (unmounted from the dock while it stays in the registry). */
  canClose: boolean;
  /** Whether the panel can be hidden and reopened from the Panels command. */
  canHide: boolean;
  /** Whether the panel can join a tab group with other panels. */
  canTab: boolean;
}

export interface PanelMetadata {
  title: string;
  icon: keyof typeof IconSet;
}

/** The base content panel; see the `content` capability entry below. */
export const BASE_PANEL_ID: PanelId = 'content';

/**
 * `canClose` and `canHide` are intentionally different flags: closing unmounts a
 * panel from the dock tree, while hiding only removes it from view. The base
 * `content` panel allows neither, and also cannot float or be a tab host.
 */
export const PANEL_CAPABILITIES: Readonly<Record<PanelId, PanelCapabilities>> = {
  content: { isBase: true, canFloat: false, canClose: false, canHide: false, canTab: false },
  locations: { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
  tags: { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
  'saved-searches': { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
  inspector: { isBase: false, canFloat: true, canClose: true, canHide: true, canTab: true },
};

/** Display metadata for menus, tooltips and toolbar labels. */
// prettier-ignore
export const PANEL_METADATA: Readonly<Record<PanelId, PanelMetadata>> = {
  content:                        { title: 'Content',                      icon: 'MEDIA' },
  locations:                      { title: 'Locations',                    icon: 'FOLDER_CLOSE' },
  tags:                           { title: 'Tags',                         icon: 'TAG_TREE' },
  'saved-searches':               { title: 'Saved Searches',               icon: 'SEARCH' },
  inspector:                      { title: 'File Metadata',                icon: 'META_INFO' },
};

export function isBasePanel(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].isBase;
}

export function canPanelFloat(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].canFloat;
}

export function canPanelTab(panelId: PanelId): boolean {
  return PANEL_CAPABILITIES[panelId].canTab;
}

export function isPanelId(value: unknown): value is PanelId {
  return typeof value === 'string' && (PanelIds as readonly string[]).includes(value);
}
