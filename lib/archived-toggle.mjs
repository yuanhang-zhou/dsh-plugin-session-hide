/**
 * Pure helpers for dsh-plugin-session-hide v2 (archived-sessions toggle).
 *
 * The plugin owns no list of its own: it drives the built-in view filter of
 * ui-workspace (`archivedFilter` ∈ {'default','show','only'}) through that
 * plugin's shared view store instance, resolved from the 'sidebar.workspaces'
 * slot registration. These helpers hold the decisions that do not need a DOM:
 * the next filter, the one-time migration, the store-handle checks, the
 * placement verdict from measured geometry.
 *
 * The block below is embedded verbatim (minus `export`) in client.js between the
 * <session-hide-pure> markers; scripts/validate.mjs checks both copies match.
 */

// <session-hide-pure>
/** Persist name of ui-workspace's view store; used only as a handle fingerprint (the plugin never writes it). */
export const VIEW_PERSIST = 'dsh.workspace.view.v5'

/** Filter value that hides archived rows (the built-in default). */
export const HIDDEN_MODE = 'default'

/** Filter value the button applies when showing archived rows: archived only, still grouped by workspace. */
export const VISIBLE_MODE = 'only'

/** Hit area of the header button, matching the host's 28px header buttons. */
export const HIT = 28

/** Persist key of the plugin's one-time migration flag. */
export const MIGRATION_KEY = 'dsh.plugin.session-archived-toggle.v1'

/** Whether archived rows are visible under `current` (any non-default filter: 'show' or 'only'). */
export function archivedVisible(current) {
  return (current ?? HIDDEN_MODE) !== HIDDEN_MODE
}

/** Filter a click applies: visible → hidden, hidden → VISIBLE_MODE. */
export function nextFilter(current) {
  return archivedVisible(current) ? HIDDEN_MODE : VISIBLE_MODE
}

/**
 * One-time migration for the first enable. `migrated` is the persisted flag and
 * `current` the live filter. Returns the filter to apply (null = leave it) and
 * whether the flag still has to be written.
 */
export function migrationPlan(migrated, current) {
  if (migrated === true) return { filter: null, mark: false }
  return { filter: archivedVisible(current) ? HIDDEN_MODE : null, mark: true }
}

/** Coerce a rehydrated migration flag to a boolean. */
export function normalizeMigrated(value) {
  return value === true
}

/**
 * Pick the shared ui-workspace view store instance from the entries registered
 * under 'sidebar.workspaces'. `create(handle)` is injected for tests (default
 * handle.create()). Returns { instance, reason }: the instance is non-null only
 * when an entry declares a store whose persist fingerprint matches, whose
 * create() yields the same complete instance twice (ui-workspace overrides
 * create() to return its shared instance) and which exposes
 * actions.setArchivedFilter. Reasons: 'empty', 'no-store', 'persist-mismatch',
 * 'create-failed', 'incomplete', 'not-shared'.
 */
export function resolveViewStore(entries, { create = (handle) => handle.create(), warn = () => {} } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return { instance: null, reason: 'empty' }
  let reason = 'no-store'
  for (const entry of entries) {
    const handle = entry && entry.store
    if (!handle || typeof handle.create !== 'function') continue
    if (!handle.spec || handle.spec.persist !== VIEW_PERSIST) {
      reason = 'persist-mismatch'
      continue
    }
    let instance
    try {
      instance = create(handle)
    } catch (error) {
      reason = 'create-failed'
      warn('view store create() failed:', error)
      continue
    }
    if (!instance || typeof instance.getSnapshot !== 'function' || typeof instance.subscribe !== 'function'
      || !instance.actions || typeof instance.actions.setArchivedFilter !== 'function') {
      reason = 'incomplete'
      continue
    }
    let again
    try {
      again = create(handle)
    } catch (error) {
      again = undefined
    }
    if (again !== instance) {
      reason = 'not-shared'
      warn('sidebar.workspaces store is not the shared view instance')
      continue
    }
    return { instance, reason: null }
  }
  return { instance: null, reason }
}

/**
 * Placement verdict from measured header geometry. Reasons: 'no-anchor'
 * (header or layer missing/hidden), 'rail' (collapsed sidebar), 'search'
 * (search expanded), 'space' (less than HIT px between the title and the search
 * button), 'occluded' (another element covers the spot). Otherwise
 * { placement: { left, top } } relative to the overlay layer.
 */
export function decidePlacement({ header, layer, wide, searchExpanded, leftLimit, rightEdge, coverInside, search, layerRect }) {
  if (!header || !layer) return { reason: 'no-anchor' }
  if (!wide) return { reason: 'rail' }
  if (searchExpanded) return { reason: 'search' }
  if (!(rightEdge - leftLimit >= HIT)) return { reason: 'space' }
  if (!coverInside) return { reason: 'occluded' }
  return { placement: { left: rightEdge - HIT - layerRect.left, top: search.top + (search.height - HIT) / 2 - layerRect.top } }
}

// </session-hide-pure>
