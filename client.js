/**
 * dsh-plugin-session-hide v3 — Client half (browser module-table factory).
 *
 * Keeps archived sessions hidden by default and adds one toggle button to the
 * workspace header — immediately left of its search button — that shows or hides
 * every archived session; shown archived sessions stay grouped by workspace.
 *
 * The button is a real child of the host header: the plugin inserts a
 * right-aligned flex <span data-session-hide-slot> into the header's flex flow right
 * before the search area and renders the button into it with ReactDOM.createPortal.
 * Position and spacing therefore come from the header's own flex layout and gap,
 * exactly like the host's search / view-options / add-workspace buttons, and the
 * button scrolls with the header natively — no coordinate measuring, no delay.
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
 * Only baseline modules are required: react, react-dom and @deepseek-ai/dsh-client-store.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-session-hide',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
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

    /**
     * Geometry of the host's header icon buttons, mirrored so the toggle matches its
     * neighbours (dsh-client-ui-workspace WorkspaceBrowser.module.css: .iconButton is a
     * 28px box with --dsw-radius-sm = 8px corners and 16px glyphs; .sectionHeader gap = 4px).
     */
    const HOST_BUTTON = Object.freeze({ size: HIT, radius: 8, icon: 16, gap: 4 })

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
    // </session-hide-pure>

    const NS = 'session-hide'
    const TOGGLE_ID = 'session-hide.archived-toggle'
    const OVERLAY_ORDER = -10 // shell.overlay entry; the entry itself renders only the portal
    const SLOT = 'sidebar.workspaces' // ui-workspace registers the workspace browser, and its view store, here
    const HEADER = '[data-sidebar-workspace-header]' // stable marker published by ui-workspace
    const SLOT_MARKER = 'data-session-hide-slot' // our slot span inside the header
    const SYNC_MS = 500 // heartbeat: re-sync only while the slot is missing or detached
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

    /**
     * The header's search button: its first <button> that is not our own. In wide mode
     * that is the search button (DOM order: label, search area, trailing actions). The
     * collapsed rail header has no inline search input, so it has no search button — only
     * the add-workspace button, which must not be mistaken for one.
     */
    function findSearchButton(header) {
      if (!header || typeof header.querySelectorAll !== 'function') return null
      if (header.querySelector('input[type="text"]') === null) return null
      for (const button of header.querySelectorAll('button')) {
        if (!(button.closest && button.closest('[' + SLOT_MARKER + ']'))) return button
      }
      return null
    }

    /** The direct child of `parent` that contains `node`, or null. */
    function directChildOf(parent, node) {
      let current = node
      while (current && current.parentElement !== parent) current = current.parentElement
      return current && current.parentElement === parent ? current : null
    }

    // Mirrors the host's .iconButton: 28px box, 8px radius (--dsw-radius-sm), transparent
    // background, secondary label colour, hover background, 2px inner focus ring; the pressed
    // state uses the active background/primary label. Spacing to the neighbours comes from the
    // header's own flex gap. Theme tokens only (--dsw-alias-*); px otherwise.
    const STYLE = `
.session-hide-toggle-button{position:relative;display:inline-flex;align-items:center;justify-content:center;flex:none;width:${HOST_BUTTON.size}px;height:${HOST_BUTTON.size}px;margin:0;padding:0;border:none;border-radius:${HOST_BUTTON.radius}px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;box-sizing:border-box;animation:session-hide-wide-in 200ms ease-in-out}
.session-hide-toggle-button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.session-hide-toggle-button[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
@media (hover:hover){.session-hide-toggle-button:not([aria-pressed="true"]):hover{background:var(--dsw-alias-interactive-bg-hover)}}
@media (prefers-reduced-motion:reduce){.session-hide-toggle-button{animation:none}}
@keyframes session-hide-wide-in{from{opacity:0}}
`

    /**
      * shell.overlay entry. Inserts a right-aligned flex <span data-session-hide-slot> into the
      * host header right before the search area and portals the button into it, so the button is
     * laid out and scrolled by the header itself like the host's other controls. The button is
     * not rendered while the header has no search button (collapsed rail) or the search box is
     * expanded. Host re-renders that replace the header are picked up by observers on the header
     * and its parent plus a light heartbeat that only acts while the slot is missing or detached.
     * Unmounting removes the slot, the heartbeat and every observer. Pressed means archived rows
     * are visible (any non-default built-in filter); the archived count lives only in the tooltip.
     */
    function ArchivedToggleButton({ filterSource, toggle, useWorkspaces, t }) {
      // Live built-in filter (the source reads the shared view store instance).
      const filter = useSyncExternalStore(filterSource.subscribe, filterSource.getSnapshot)
      const pressed = archivedVisible(filter)
      const archivedCount = useWorkspaces((state) => (state.archivedSessionIds ?? []).length)
      // { slot, visible }: where the button lives and whether it should be rendered there.
      const [mount, setMount] = useState({ slot: null, visible: false })
      const slotRef = useRef(null)

      useLayoutEffect(() => {
        if (typeof document === 'undefined') return undefined
        let heartbeat = 0
        let observedHeader = null
        const disposers = []
        const disconnectAll = () => { for (const dispose of disposers.splice(0)) dispose() }
        const sync = () => {
          const header = document.querySelector(HEADER)
          const search = findSearchButton(header)
          const anchor = search ? directChildOf(header, search) : null
          let slot = slotRef.current
          if (header && search && anchor) {
            if (!slot || !slot.isConnected || slot.parentElement !== header) {
              if (slot && slot.parentNode) slot.parentNode.removeChild(slot)
              // A previous plugin lifetime may have left a slot behind (e.g. an interrupted
              // reload): drop every stale slot in this header before inserting a fresh one.
              for (const stale of header.querySelectorAll('[' + SLOT_MARKER + ']')) {
                if (stale !== slot && stale.parentNode) stale.parentNode.removeChild(stale)
              }
              slot = document.createElement('span')
              slot.setAttribute(SLOT_MARKER, '')
              // A right-aligned flex box that takes all free space. The header's search slot
              // carries margin-left:auto, which would otherwise swallow the free space and
              // strand the button next to the title (display:contents), while an auto margin of
              // our own would split the space in half. Growing first leaves the auto margin
              // nothing, so the button ends up exactly one header gap left of the search area.
              slot.style.display = 'flex'
              slot.style.flex = '1 1 auto'
              slot.style.minWidth = '0'
              slot.style.justifyContent = 'flex-end'
              slot.style.alignItems = 'center'
              header.insertBefore(slot, anchor)
              slotRef.current = slot
            }
            // The host may re-order the header's children: keep the slot right before the search area.
            if (slot.nextElementSibling !== anchor) header.insertBefore(slot, anchor)
          } else if (slot) {
            // Collapsed rail or no header: nothing to attach to.
            if (slot.parentNode) slot.parentNode.removeChild(slot)
            slotRef.current = null
            slot = null
          }
          if (header !== observedHeader) {
            observedHeader = header
            disconnectAll()
            if (header && typeof MutationObserver !== 'undefined') {
              // Search expand/collapse changes the search button's aria-expanded and the header's children.
              const onHeader = new MutationObserver(sync)
              onHeader.observe(header, { attributes: true, childList: true, subtree: true, attributeFilter: ['aria-expanded', 'class'] })
              disposers.push(() => onHeader.disconnect())
              // The host replacing the header inside the same parent (HMR, wide/rail switch).
              if (header.parentElement) {
                const onParent = new MutationObserver(sync)
                onParent.observe(header.parentElement, { childList: true })
                disposers.push(() => onParent.disconnect())
              }
            }
          }
          // Hidden (search expanded): display:none keeps the host's expanded-search layout intact —
          // a still-growing empty flex box would otherwise take width from the search box.
          const visible = slot !== null && search !== null && search.getAttribute('aria-expanded') !== 'true'
          if (slot !== null) slot.style.display = visible ? 'flex' : 'none'
          setMount((previous) => (previous.slot === slot && previous.visible === visible ? previous : { slot, visible }))
        }
        sync()
        // A whole-ancestor remount notifies nobody: re-sync on a light heartbeat, but only act
        // while the slot is gone or detached. Nothing else needs re-measuring — layout is native.
        const beat = () => {
          if (!slotRef.current || !slotRef.current.isConnected) sync()
          heartbeat = setTimeout(beat, SYNC_MS)
        }
        heartbeat = setTimeout(beat, SYNC_MS)
        return () => {
          clearTimeout(heartbeat)
          disconnectAll()
          const slot = slotRef.current
          if (slot && slot.parentNode) slot.parentNode.removeChild(slot)
          slotRef.current = null
        }
      }, [])

      if (!mount.visible || !mount.slot) return null
      const title = pressed ? t('toggle.hide', { n: archivedCount }) : t('toggle.show', { n: archivedCount })
      return createPortal(
        h(React.Fragment, null,
          h('style', null, STYLE),
          h('button', {
            type: 'button',
            className: 'session-hide-toggle-button',
            'aria-label': t('toggle.label'),
            'aria-pressed': pressed ? 'true' : 'false',
            title,
            onClick: () => toggle(),
          }, h(Glyph, { id: ARCHIVE_ICON, size: HOST_BUTTON.icon, shapes: ARCHIVE_SHAPES }))),
        mount.slot,
      )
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
