/**
 * dsh-plugin-session-hide v2 — Client half (browser module-table factory).
 *
 * Keeps archived sessions hidden by default and adds one toggle button to the
 * workspace header (immediately left of its search button) that shows or hides
 * every archived session; shown archived sessions stay grouped by workspace.
 *
 * The plugin owns no list of its own. It drives the built-in view filter of
 * ui-workspace (`archivedFilter`) through that plugin's shared view store
 * instance, resolved from the 'sidebar.workspaces' slot registration, so the
 * built-in "视图选项 → 筛选会话" menu, the archive notice's filter action and this
 * button all read and write the same persisted state (dsh.workspace.view.v5,
 * written only by the built-in store — never by this plugin).
 *
 * First enable migrates once: if archived rows are visible, switch to hidden.
 * The v1 "隐藏会话 / 恢复全部" feature is gone; its persisted key is removed here.
 * Only baseline modules are required: react and @deepseek-ai/dsh-client-store.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-session-hide',
  factory(require) {
    const React = require('react')
    const { defineStore } = require('@deepseek-ai/dsh-client-store')
    const h = React.createElement
    const { useLayoutEffect, useRef, useState, useSyncExternalStore } = React

    // <session-hide-pure>
    /** Persist name of ui-workspace's view store; used only as a handle fingerprint (the plugin never writes it). */
    const VIEW_PERSIST = 'dsh.workspace.view.v5'

    /** Filter value that hides archived rows (the built-in default). */
    const HIDDEN_MODE = 'default'

    /** Filter value the button applies when showing archived rows: archived only, still grouped by workspace. */
    const VISIBLE_MODE = 'only'

    /** Hit area of the header button, matching the host's 28px header buttons. */
    const HIT = 28

    /** Persist key of the plugin's one-time migration flag. */
    const MIGRATION_KEY = 'dsh.plugin.session-archived-toggle.v1'

    /** Whether archived rows are visible under `current` (any non-default filter: 'show' or 'only'). */
    function archivedVisible(current) {
      return (current ?? HIDDEN_MODE) !== HIDDEN_MODE
    }

    /** Filter a click applies: visible → hidden, hidden → VISIBLE_MODE. */
    function nextFilter(current) {
      return archivedVisible(current) ? HIDDEN_MODE : VISIBLE_MODE
    }

    /**
     * One-time migration for the first enable. `migrated` is the persisted flag and
     * `current` the live filter. Returns the filter to apply (null = leave it) and
     * whether the flag still has to be written.
     */
    function migrationPlan(migrated, current) {
      if (migrated === true) return { filter: null, mark: false }
      return { filter: archivedVisible(current) ? HIDDEN_MODE : null, mark: true }
    }

    /** Coerce a rehydrated migration flag to a boolean. */
    function normalizeMigrated(value) {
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
    function resolveViewStore(entries, { create = (handle) => handle.create(), warn = () => {} } = {}) {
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
    function decidePlacement({ header, layer, wide, searchExpanded, leftLimit, rightEdge, coverInside, search, layerRect }) {
      if (!header || !layer) return { reason: 'no-anchor' }
      if (!wide) return { reason: 'rail' }
      if (searchExpanded) return { reason: 'search' }
      if (!(rightEdge - leftLimit >= HIT)) return { reason: 'space' }
      if (!coverInside) return { reason: 'occluded' }
      return { placement: { left: rightEdge - HIT - layerRect.left, top: search.top + (search.height - HIT) / 2 - layerRect.top } }
    }
    // </session-hide-pure>

    const NS = 'session-hide'
    const TOGGLE_ID = 'session-hide.archived-toggle'
    const OVERLAY_ORDER = -10 // sort before popups/dialogs sharing shell.overlay so they paint above us
    const SLOT = 'sidebar.workspaces' // ui-workspace registers the workspace browser, and its view store, here
    const GAP = 4 // = workspace header gap, px
    const HEADER = '[data-sidebar-workspace-header]' // stable marker published by ui-workspace
    const OVERLAY_LAYER = '[data-shell-overlay]' // frame-wide overlay layer that hosts this entry
    const RECHECK_MS = 250 // poll only while an overlay covers the spot (it emits no event when it leaves)
    const ARCHIVE_ICON = 'dsw-icon-archive-outline-regular'

    const zh = {
      'toggle.label': '已归档会话',
      'toggle.show': '显示已归档会话（{n} 个）',
      'toggle.hide': '隐藏已归档会话（{n} 个）',
    }
    const en = {
      'toggle.label': 'Archived sessions',
      'toggle.show': 'Show archived sessions ({n})',
      'toggle.hide': 'Hide archived sessions ({n})',
    }

    // Host glyph of the icon sprite (dsw-icon-archive-outline-regular), inlined only
    // as a fallback for when the sprite symbol is missing. No UI package is required.
    const ARCHIVE_SHAPES = [
      ['path', { d: 'M13.5 2.5H2.5C1.94772 2.5 1.5 2.94772 1.5 3.5V4.5C1.5 5.05228 1.94772 5.5 2.5 5.5H13.5C14.0523 5.5 14.5 5.05228 14.5 4.5V3.5C14.5 2.94772 14.0523 2.5 13.5 2.5Z' }],
      ['path', { d: 'M2.5 5.5V13.5C2.5 13.7652 2.60536 14.0196 2.79289 14.2071C2.98043 14.3946 3.23478 14.5 3.5 14.5H12.5C12.7652 14.5 13.0196 14.3946 13.2071 14.2071C13.3946 14.0196 13.5 13.7652 13.5 13.5V5.5' }],
      ['path', { d: 'M6.5 9.5H9.5' }],
    ]

    function Glyph({ id, size, shapes }) {
      const svg = { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1, 'aria-hidden': 'true' }
      if (typeof document !== 'undefined' && document.getElementById(id) !== null) {
        return h('svg', svg, h('use', { href: '#' + id }))
      }
      return h('svg', svg, shapes.map(([tag, attrs], index) => h(tag, { key: index, ...attrs })))
    }

    function onScreen(element) {
      if (!element) return false
      const rect = element.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0
        && rect.left < window.innerWidth && rect.top < window.innerHeight
    }

    /**
     * Read the header geometry (never writing to host elements) and let
     * decidePlacement() return the box position or the reason to hide.
     */
    function computePlacement(header, layer, own) {
      if (!header || !layer) return decidePlacement({ header: false, layer: false })
      const search = header.querySelector('button')
      const wide = search !== null && header.querySelector('input[type="text"]') !== null
      const hr = header.getBoundingClientRect()
      const sr = search ? search.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 }
      if (hr.width === 0 || (search !== null && (sr.width === 0 || sr.height === 0))) return { reason: 'no-anchor' }
      const label = header.firstElementChild
      const labelRect = label && label.tagName === 'SPAN' ? label.getBoundingClientRect() : null
      const labelShown = labelRect !== null && labelRect.width > 0 && getComputedStyle(label).visibility !== 'hidden'
      const lr = layer.getBoundingClientRect()
      const rightEdge = sr.left - GAP
      const cover = document.elementFromPoint(rightEdge - HIT / 2, sr.top + sr.height / 2)
      const coverInside = !!cover && (header.contains(cover) || !!(own && own.contains(cover)))
      return decidePlacement({
        header: true, layer: true, wide,
        searchExpanded: search !== null && search.getAttribute('aria-expanded') === 'true',
        leftLimit: (labelShown ? labelRect.right : hr.left + 8) + GAP,
        rightEdge, coverInside,
        search: { top: sr.top, height: sr.height },
        layerRect: { left: lr.left, top: lr.top },
      })
    }

    function sameDecision(a, b) {
      if (a === b) return true
      if (a.placement && b.placement) return a.placement.left === b.placement.left && a.placement.top === b.placement.top
      return a.reason === b.reason
    }

    // Theme tokens only (--dsw-alias-*); geometry is literal px.
    const STYLE = `
.session-hide-toggle{position:absolute;width:${HIT}px;height:${HIT}px;box-sizing:border-box}
.session-hide-toggle-button{position:relative;display:flex;align-items:center;justify-content:center;width:${HIT}px;height:${HIT}px;margin:0;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;box-sizing:border-box}
.session-hide-toggle-button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.session-hide-toggle-button[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
@media (hover:hover){.session-hide-toggle-button:not([aria-pressed="true"]):hover{background:var(--dsw-alias-interactive-bg-hover)}}
`

    /**
     * shell.overlay entry: a 28px toggle over the workspace header. Pressed means
     * archived rows are visible (any non-default built-in filter). The archived
     * count appears only in the tooltip (no badge, per the user's request). Reads
     * host geometry only; every observer, frame loop and timer is removed on
     * unmount, and the re-measure poll runs only while the spot is covered.
     */
    function ArchivedToggleButton({ filterSource, toggle, useWorkspaces, t }) {
      // Live built-in filter (the source reads the shared view store instance).
      const filter = useSyncExternalStore(filterSource.subscribe, filterSource.getSnapshot)
      const pressed = archivedVisible(filter)
      const archivedCount = useWorkspaces((state) => (state.archivedSessionIds ?? []).length)
      const [decision, setDecision] = useState({ reason: 'no-anchor' })
      const decisionRef = useRef(null)
      decisionRef.current = decision
      const rootRef = useRef(null)

      useLayoutEffect(() => {
        if (typeof document === 'undefined') return undefined
        let layer = document.querySelector(OVERLAY_LAYER)
        const frameRoot = layer ? layer.offsetParent : null
        let raf = 0
        let recheck = 0
        const animating = () => !!frameRoot && typeof frameRoot.hasAttribute === 'function'
          && (frameRoot.hasAttribute('data-animating') || frameRoot.hasAttribute('data-dragging'))
        const measure = () => {
          const header = document.querySelector(HEADER)
          layer = layer || document.querySelector(OVERLAY_LAYER)
          const anchorLayer = (rootRef.current && rootRef.current.offsetParent) || layer
          const next = computePlacement(header, anchorLayer, rootRef.current)
          if (!sameDecision(next, decisionRef.current)) {
            decisionRef.current = next
            setDecision(next)
          }
          // Follow sidebar collapse/expand animations and width drags frame by frame.
          if (animating() && raf === 0) {
            raf = requestAnimationFrame(() => { raf = 0; measure() })
          }
          // Only a covering overlay emits nothing when it goes away: poll just for that case.
          if (next.reason === 'occluded' && recheck === 0) {
            recheck = setTimeout(() => { recheck = 0; measure() }, RECHECK_MS)
          } else if (next.reason !== 'occluded' && recheck !== 0) {
            clearTimeout(recheck)
            recheck = 0
          }
        }
        measure()
        const disposers = []
        const header = document.querySelector(HEADER)
        if (header && typeof ResizeObserver !== 'undefined') {
          const observer = new ResizeObserver(measure)
          observer.observe(header)
          disposers.push(() => observer.disconnect())
        }
        if (typeof MutationObserver !== 'undefined') {
          if (header) {
            const observer = new MutationObserver(measure)
            observer.observe(header, { attributes: true, childList: true, subtree: true, attributeFilter: ['class', 'aria-expanded', 'style'] })
            disposers.push(() => observer.disconnect())
          }
          if (frameRoot) {
            const observer = new MutationObserver(measure)
            observer.observe(frameRoot, { attributes: true, attributeFilter: ['data-animating', 'data-dragging', 'data-sidebar-collapsed', 'data-sidebar-drawer', 'style'] })
            disposers.push(() => observer.disconnect())
          }
        }
        window.addEventListener('resize', measure)
        return () => {
          if (raf !== 0) cancelAnimationFrame(raf)
          if (recheck !== 0) clearTimeout(recheck)
          window.removeEventListener('resize', measure)
          for (const dispose of disposers) dispose()
        }
      }, [])

      const shown = decision.placement !== undefined
      const title = pressed ? t('toggle.hide', { n: archivedCount }) : t('toggle.show', { n: archivedCount })
      return h('div', {
        ref: rootRef,
        'data-session-hide-toggle': '',
        'data-session-hide-pressed': pressed ? 'true' : 'false',
        style: {
          position: 'absolute',
          left: decision.placement ? decision.placement.left : 0,
          top: decision.placement ? decision.placement.top : 0,
          width: HIT,
          height: HIT,
          display: shown ? 'block' : 'none',
          pointerEvents: shown ? 'auto' : 'none',
        },
      },
      h('style', null, STYLE),
      shown ? h('button', {
        type: 'button',
        className: 'session-hide-toggle-button',
        'aria-label': t('toggle.label'),
        'aria-pressed': pressed ? 'true' : 'false',
        title,
        onClick: () => toggle(),
      },
      h(Glyph, { id: ARCHIVE_ICON, size: 16, shapes: ARCHIVE_SHAPES })) : null)
    }
    ArchivedToggleButton.displayName = 'SessionHideArchivedToggleButton'

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const warn = (...args) => console.warn('session-hide:', ...args)

        // v1 kept its own hidden-session list under this key; v2 has no use for it. Drop it once.
        try {
          localStorage.removeItem('dsh.plugin.session-hide.v1')
        } catch (error) {
          warn('legacy key cleanup failed:', error)
        }

        // One-time migration flag (plugin-private persist key; nothing else is stored by the plugin).
        const flags = defineStore({
          init: () => ({ migrated: false }),
          persist: MIGRATION_KEY,
          actions: {
            markMigrated(draft) { draft.migrated = true },
          },
        }).create()
        const flagSnapshot = flags.getSnapshot()
        if (!flagSnapshot || typeof flagSnapshot !== 'object' || normalizeMigrated(flagSnapshot.migrated) !== flagSnapshot.migrated) {
          flags.store.set({ migrated: normalizeMigrated(flagSnapshot && flagSnapshot.migrated) })
        }

        // The button's snapshot source: reads the live built-in filter from the shared view
        // store instance and mirrors its change notifications; 'default' while unavailable.
        let view = null
        let unsubscribeView = () => {}
        let disposed = false
        const listeners = new Set()
        const emit = () => { for (const fn of [...listeners]) fn() }
        const filterSource = {
          getSnapshot: () => {
            if (view === null) return HIDDEN_MODE
            try {
              return view.getSnapshot().archivedFilter ?? HIDDEN_MODE
            } catch (error) {
              warn('view store snapshot failed:', error)
              return HIDDEN_MODE
            }
          },
          subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
        }

        const attach = () => {
          if (disposed) return
          let entries
          try {
            entries = ctx.slots.entries(SLOT)
          } catch (error) {
            warn('slots.entries failed:', error)
            return
          }
          const { instance } = resolveViewStore(entries, { warn })
          if (instance === view) return
          unsubscribeView()
          view = instance
          unsubscribeView = view === null ? () => {} : view.subscribe(emit)
          emit()
        }
        const migrate = () => {
          if (disposed || view === null) return
          const plan = migrationPlan(flags.getSnapshot().migrated === true, view.getSnapshot().archivedFilter)
          if (plan.filter !== null) {
            try {
              view.actions.setArchivedFilter(plan.filter)
            } catch (error) {
              warn('setArchivedFilter rejected:', error)
            }
          }
          if (plan.mark) flags.actions.markMigrated()
        }
        const toggle = () => {
          if (disposed) {
            warn('toggle after unload ignored')
            return
          }
          if (view === null) attach()
          if (view === null) {
            warn('workspace view store unavailable; toggle ignored')
            return
          }
          try {
            view.actions.setArchivedFilter(nextFilter(view.getSnapshot().archivedFilter))
          } catch (error) {
            warn('setArchivedFilter rejected:', error) // expected refusal: log only, no toast
          }
        }

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-hide: locale')
        // Resolve the view store now and again whenever the sidebar.workspaces registration changes
        // (ui-workspace loading later or reloading); release both subscriptions on unload.
        ctx.effect(() => {
          const onChange = () => { attach(); migrate() }
          attach()
          migrate()
          const unsubscribeSlots = ctx.slots.subscribe(SLOT, onChange)
          return () => {
            disposed = true
            unsubscribeSlots()
            unsubscribeView()
            unsubscribeView = () => {}
            view = null
          }
        }, 'session-hide: attach view store')

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: TOGGLE_ID,
          order: OVERLAY_ORDER,
          locale: NS,
          inject: () => ({ filterSource, toggle }),
        }, ArchivedToggleButton))
      },
    }
  },
})
