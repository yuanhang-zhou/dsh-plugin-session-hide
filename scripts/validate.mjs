#!/usr/bin/env node
/**
 * Validation for dsh-plugin-session-hide (v3, archived-sessions toggle rendered
 * inside the host header). Exit 1 when any check fails.
 *
 *   node dsh-plugin-session-hide/scripts/validate.mjs
 *
 * Part 1 — static: v1 removal, manifest fields, locale parity, require allowlist
 * (react, react-dom, dsh-client-store), portal/slot markers, no coordinate
 * positioning, theme-token-only styles, and that the pure block embedded in
 * client.js is identical to lib/archived-toggle.mjs.
 * Part 2 — behavioral: loads client.js through a fake window.__ModuleLoader__
 * with a fake module table (react, react-dom with createPortal, dsh-client-store
 * shims), runs apply() against a fake Cordis context that carries a fake
 * ui-workspace view-store registration (view-store guards, toggle, pressed-state
 * sync, one-time migration, legacy-key cleanup, unload), and renders the button
 * component against a mini DOM tree with a real parent/child structure to check
 * that the display:contents slot is inserted into the header before the search
 * area, that the button is portalled into it without left/top coordinates, that it
 * disappears for the collapsed rail and the expanded search, that a replaced
 * header gets the slot back (observer and heartbeat), and that unmount leaves no
 * node, timer or observer behind.
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const bundle = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(path.join(bundle, file), 'utf8')
const rel = (file) => path.relative(process.cwd(), path.join(bundle, file)).split(path.sep).join('/')
const failures = []
const passes = []
const detail = (value) => (value === undefined ? '' : ` — ${value}`)
function check(name, ok, info) {
  ;(ok ? passes : failures).push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail(info)}`)
}
const sameSet = (a, b) => Array.isArray(a) && a.length === b.length && a.every((value) => b.includes(value))
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ---------------------------------------------------------------------------
// Part 1 — static checks
// ---------------------------------------------------------------------------
const REQUIRED_FILES = [
  'package.json', 'cordis.patch.yml', 'index.js', 'client.js', 'locale/zh.json', 'locale/en.json',
  'lib/archived-toggle.mjs', 'scripts/validate.mjs', 'test/archived-toggle.test.mjs',
]
for (const file of REQUIRED_FILES) check(`file exists: ${rel(file)}`, existsSync(path.join(bundle, file)))
if (REQUIRED_FILES.some((file) => !existsSync(path.join(bundle, file)))) {
  report()
  process.exit(1)
}
check('v1 files removed: lib/hide-set.mjs and test/hide-set.test.mjs',
  !existsSync(path.join(bundle, 'lib/hide-set.mjs')) && !existsSync(path.join(bundle, 'test/hide-set.test.mjs')))

const pkg = JSON.parse(read('package.json'))
check('package.json name is dsh-plugin-session-hide', pkg.name === 'dsh-plugin-session-hide', pkg.name)
check('package.json engines.dsh is ^0.3.0-rc.2', pkg.engines?.dsh === '^0.3.0-rc.2', pkg.engines?.dsh)
check('package.json dsh.bundle.patch points to cordis.patch.yml', pkg.dsh?.bundle?.patch === './cordis.patch.yml', pkg.dsh?.bundle?.patch)
check('package.json dsh.client.platform is web', pkg.dsh?.client?.platform === 'web', pkg.dsh?.client?.platform)
check('package.json dsh.client.inject left untouched (manifest changes need a restart)',
  eq(pkg.dsh?.client?.inject, ['@deepseek-ai/dsh-client-ui-context-menu', '@deepseek-ai/dsh-client-ui-workspace']), JSON.stringify(pkg.dsh?.client?.inject))
check('package.json exports . / ./client / locale / icon',
  pkg.exports?.['.'] === './index.js' && pkg.exports?.['./client'] === './client.js'
  && pkg.exports?.['./locale/*.json'] === './locale/*.json' && pkg.exports?.['./icon'] === './icon.svg', JSON.stringify(pkg.exports))
check('package.json description describes the v2 toggle', typeof pkg.description === 'string' && /archived/i.test(pkg.description) && !/restore/i.test(pkg.description), pkg.description)
check('package.json is private ESM', pkg.private === true && pkg.type === 'module')

const patch = read('cordis.patch.yml')
check('cordis.patch.yml inserts one row id session-hide named after the package',
  /- insert:\s*\[\{\s*id:\s*session-hide,\s*name:\s*'dsh-plugin-session-hide'\s*\}\]/.test(patch), patch.trim())
const host = read('index.js')
check('index.js exports only an empty apply', (host.match(/^export /gm) ?? []).length === 1 && /export function apply\(\) \{\}/.test(host))

const client = read('client.js')
const requires = [...client.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1])
const BASELINE = new Set(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/dsh-client-store', '@deepseek-ai/cordis', 'zod'])
check('client.js requires only baseline module-table ids (react, react-dom, dsh-client-store)', requires.length > 0 && requires.every((id) => BASELINE.has(id)), requires.join(', '))
check('client.js never requires a Harness Client UI package', !requires.some((id) => id.startsWith('@deepseek-ai/dsh-client-ui-')))
check('react-dom comes from the module table (ui-react provides react-dom) and createPortal is used',
  requires.includes('react-dom') && /const \{ createPortal \} = require\('react-dom'\)/.test(client) && /return createPortal\(/.test(client))
check('client.js registers once through window.__ModuleLoader__.load with id equal to the package name',
  (client.match(/__ModuleLoader__\.load\(/g) ?? []).length === 1
  && /window\.__ModuleLoader__\.load\(\{\s*id:\s*'dsh-plugin-session-hide',\s*factory\(require\) \{/.test(client))
check('client.js returns { inject, apply } with inject exactly [slots, locale]',
  /return \{\s*inject:\s*\['slots', 'locale'\],\s*apply\(ctx\) \{/.test(client))

// v1 removal
const v1Patterns = [
  ['contextMenus.register', /contextMenus/],
  ['contextMenu.icon registration', /contextMenu\.icon/],
  ['restoreAll', /restoreAll/],
  ['hide/restore/toast copy keys', /menu\.hide|restore\.|toast\./],
  ['hidden-set helpers', /normalizeHidden|addHidden|removeHidden|hiddenArchived|planRestore|restoreSequentially/],
  ['archive/unarchive service calls', /archiveSession|unarchiveSession|uiWorkspace/],
]
for (const [label, pattern] of v1Patterns) check(`client.js no longer contains v1 ${label}`, !pattern.test(client))
const legacyKeyUses = [...client.matchAll(/dsh\.plugin\.session-hide\.v1/g)].length
check('client.js touches the v1 key dsh.plugin.session-hide.v1 exactly once, in a removeItem cleanup',
  legacyKeyUses === 1 && /localStorage\.removeItem\('dsh\.plugin\.session-hide\.v1'\)/.test(client), `${legacyKeyUses} use(s)`)
const localStorageUses = [...client.matchAll(/localStorage\.(\w+)/g)].map((match) => match[1])
check('client.js uses localStorage only for that cleanup (never writes dsh.workspace.view.v5)', eq(localStorageUses, ['removeItem']) && !client.includes('localStorage.setItem'), localStorageUses.join(','))
check('client.js: no document.body.append / second app root', !/document\.body\.append|createRoot\(/.test(client))

// v3 mechanism: a real header child through a display:contents slot + React portal
check('client.js inserts a right-aligned, free-space-filling flex slot marked data-session-hide-slot before the search area (not display:contents)',
  /const SLOT_MARKER = 'data-session-hide-slot'/.test(client) && /setAttribute\(SLOT_MARKER, ''\)/.test(client)
  && /slot\.style\.display = 'flex'/.test(client) && /slot\.style\.flex = '1 1 auto'/.test(client) && /slot\.style\.minWidth = '0'/.test(client)
  && /slot\.style\.justifyContent = 'flex-end'/.test(client) && /slot\.style\.alignItems = 'center'/.test(client)
  && /header\.insertBefore\(slot, anchor\)/.test(client) && !/slot\.style\.display = 'contents'/.test(client))
check('client.js hides the slot with display:none while the search is expanded (host expanded-search layout keeps its width)',
  /slot\.style\.display = visible \? 'flex' : 'none'/.test(client))
check('client.js re-orders the slot back before the search area when the host moves it and removes stale duplicate slots first',
  /if \(slot\.nextElementSibling !== anchor\) header\.insertBefore\(slot, anchor\)/.test(client)
  && /for \(const stale of header\.querySelectorAll\('\[' \+ SLOT_MARKER \+ '\]'\)\)/.test(client) && /if \(stale !== slot && stale\.parentNode\) stale\.parentNode\.removeChild\(stale\)/.test(client))
check('client.js excludes its own button when locating the host search button and needs the inline search input (wide mode)',
  /header\.querySelector\('input\[type="text"\]'\) === null\) return null/.test(client) && /button\.closest\('\[' \+ SLOT_MARKER \+ '\]'\)/.test(client))
check('client.js no longer positions by measured coordinates (no absolute left/top, no elementFromPoint, no scroll listeners)',
  !/position:\s*'absolute'/.test(client) && !/elementFromPoint|getBoundingClientRect|decidePlacement|computePlacement/.test(client)
  && !/addEventListener\('scroll'/.test(client) && !/requestAnimationFrame/.test(client))
check('client.js re-syncs through header/parent MutationObservers and a heartbeat that acts only while the slot is missing or detached',
  /new MutationObserver\(sync\)/.test(client) && /observe\(header, \{ attributes: true, childList: true, subtree: true, attributeFilter: \['aria-expanded', 'class'\] \}\)/.test(client)
  && /observe\(header\.parentElement, \{ childList: true \}\)/.test(client)
  && /if \(!slotRef\.current \|\| !slotRef\.current\.isConnected\) sync\(\)/.test(client))
check('client.js hides the button for the collapsed rail and the expanded search',
  /search\.getAttribute\('aria-expanded'\) !== 'true'/.test(client) && /if \(!mount\.visible \|\| !mount\.slot\) return null/.test(client))
check('client.js removes the slot, the heartbeat and every observer on unmount',
  /clearTimeout\(heartbeat\)/.test(client) && /disconnectAll\(\)/.test(client) && /if \(slot && slot\.parentNode\) slot\.parentNode\.removeChild\(slot\)/.test(client))

// v2 semantics kept
check('client.js resolves the ui-workspace view store through ctx.slots.entries/subscribe on sidebar.workspaces',
  /ctx\.slots\.entries\(SLOT\)/.test(client) && /ctx\.slots\.subscribe\(SLOT, onChange\)/.test(client) && /const SLOT = 'sidebar\.workspaces'/.test(client))
check('client.js: visible mode is only (captain decision), hidden mode is default',
  /const VISIBLE_MODE = 'only'/.test(client) && /const HIDDEN_MODE = 'default'/.test(client))
check('client.js: the shell.overlay entry id is session-hide.archived-toggle',
  /const TOGGLE_ID = 'session-hide\.archived-toggle'/.test(client) && /id:\s*TOGGLE_ID\b/.test(client))
check('client.js: button carries aria-pressed and a fixed aria-label',
  /'aria-pressed':\s*pressed \? 'true' : 'false'/.test(client) && /'aria-label':\s*t\('toggle\.label'\)/.test(client))
check('client.js renders no count badge; the archived count (useWorkspaces archivedSessionIds) stays in the tooltip only',
  !/session-hide-toggle-badge|formatCount/.test(client)
  && /useWorkspaces\(\(state\) => \(state\.archivedSessionIds \?\? \[\]\)\.length\)/.test(client)
  && /t\('toggle\.show', \{ n: archivedCount \}\)/.test(client) && /t\('toggle\.hide', \{ n: archivedCount \}\)/.test(client))
check('client.js: expected failures go to console.warn, none to console.error', /console\.warn\('session-hide:'/.test(client) && !/console\.error/.test(client))
check('client.js: anchored on [data-sidebar-workspace-header]', client.includes('[data-sidebar-workspace-header]'))
check('client.js: styles use only --dsw-alias-* tokens and literal px', !/var\(--(?!dsw-alias-)/.test(client) && !/#[0-9a-fA-F]{6}\b|rgba?\(/.test(client))
check('client.js: no writes to host elements other than its own slot (no classList/style assignment on queried nodes)',
  !/querySelector\([^)]*\)\??\.(classList|style|appendChild|remove\()/g.test(client))

const zhJson = JSON.parse(read('locale/zh.json'))
const enJson = JSON.parse(read('locale/en.json'))
const expectedKeys = ['meta', 'toggle.hide', 'toggle.label', 'toggle.show']
check('locale zh/en have exactly meta + toggle.label/show/hide', eq(Object.keys(zhJson).sort(), expectedKeys) && eq(Object.keys(enJson).sort(), expectedKeys), JSON.stringify(Object.keys(zhJson)))
check('locale meta.title / meta.description present in zh and en',
  [zhJson, enJson].every((dict) => typeof dict.meta?.title === 'string' && typeof dict.meta?.description === 'string'))
check('locale copy no longer mentions hide/restore of the v1 feature', !/restore|恢复|隐藏会话/.test(JSON.stringify([zhJson, enJson])))
const readme = read('README.md')
check('README describes the header-child/portal approach and the toggle, not the v1 menu action',
  /archived/i.test(readme) && /header/i.test(readme) && /portal|child of the header|inside the header/i.test(readme) && !/context menu.*hide/i.test(readme))
const design = readFileSync(path.resolve(bundle, '..', '.scratch/research/session-archived-toggle-design.md'), 'utf8')
check('design doc describes the v3 header-child/portal approach', /createPortal|portal/i.test(design) && /data-session-hide-slot/.test(design))
const otherSources = ['lib/archived-toggle.mjs', 'test/archived-toggle.test.mjs', 'locale/zh.json', 'locale/en.json', 'README.md']
  .map((file) => [file, read(file)]).filter(([, text]) => /hide-set|hideSet|hide_set/.test(text)).map(([file]) => file)
check('no hide-set references remain in lib/test/locale/README', otherSources.length === 0, otherSources.join(', '))

const pureBlock = (text) => {
  const match = /\/\/ <session-hide-pure>\n([\s\S]*?)\/\/ <\/session-hide-pure>/.exec(text)
  // Compare modulo indentation and blank lines (client.js nests the block inside its factory).
  return match ? match[1].split('\n').map((line) => line.replace(/^export /, '').trim()).filter((line) => line !== '') : null
}
const pureInLib = pureBlock(read('lib/archived-toggle.mjs'))
const pureInClient = pureBlock(client)
check('pure block embedded in client.js is identical to lib/archived-toggle.mjs',
  pureInLib !== null && pureInClient !== null && eq(pureInLib, pureInClient), `${pureInClient?.length ?? 0} lines`)

// ---------------------------------------------------------------------------
// Part 2 — behavioral harness
// ---------------------------------------------------------------------------
const runtime = await runHarness(client, { zhJson, enJson, pkg })
for (const result of runtime) check(result.name, result.ok, result.info)

report()

function report() {
  for (const line of passes) console.log(line)
  for (const line of failures) console.error(line)
  console.log(`\n${passes.length} passed, ${failures.length} failed — dsh-plugin-session-hide`)
  if (failures.length > 0) process.exit(1)
}

async function runHarness(clientSource, { zhJson, enJson, pkg }) {
  const results = []
  const checkH = (name, ok, info) => results.push({ name, ok, info })
  const consoleWarnings = []
  const originalWarn = console.warn
  const originalError = console.error
  console.warn = (...args) => { consoleWarnings.push(args) }
  console.error = (...args) => { consoleWarnings.push(['[console.error]', ...args]) }

  // Mini DOM with a real parent/child structure -----------------------------------
  const mutationObservers = new Set()
  const timers = new Map()
  let timerSeq = 0
  const SLOT_MARKER = 'data-session-hide-slot'
  const node = ({ tag = 'DIV', attrs = {}, root = false } = {}) => {
    const el = {
      tagName: tag, attrs: { ...attrs }, parentNode: null, childNodes: [], style: {}, isRoot: root,
      setAttribute(name, value) { this.attrs[name] = String(value) },
      getAttribute(name) { return name in this.attrs ? this.attrs[name] : null },
      hasAttribute(name) { return name in this.attrs },
      get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return !!n.isRoot },
      get parentElement() { return this.parentNode },
      get firstElementChild() { return this.childNodes[0] ?? null },
      get nextSibling() { const p = this.parentNode; if (!p) return null; const i = p.childNodes.indexOf(this); return p.childNodes[i + 1] ?? null },
      get nextElementSibling() { return this.nextSibling },
      appendChild(child) { return this.insertBefore(child, null) },
      insertBefore(child, ref) {
        if (child.parentNode) child.parentNode.removeChild(child)
        const index = ref ? this.childNodes.indexOf(ref) : -1
        if (ref && index < 0) throw new Error('NotFoundError: reference is not a child')
        if (index < 0) this.childNodes.push(child)
        else this.childNodes.splice(index, 0, child)
        child.parentNode = this
        return child
      },
      removeChild(child) {
        const index = this.childNodes.indexOf(child)
        if (index < 0) throw new Error('NotFoundError: not a child')
        this.childNodes.splice(index, 1)
        child.parentNode = null
        return child
      },
      querySelectorAll(selector) {
        const out = []
        for (const child of this.childNodes) {
          if (matches(child, selector)) out.push(child)
          out.push(...child.querySelectorAll(selector))
        }
        return out
      },
      querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null },
      closest(selector) { let n = this; while (n) { if (matches(n, selector)) return n; n = n.parentNode } return null },
      contains(other) { let n = other; while (n) { if (n === this) return true; n = n.parentNode } return false },
    }
    return el
  }
  const matches = (el, selector) => {
    const match = /^([a-zA-Z]+)?(?:\[([a-zA-Z-]+)(?:="([^"]*)")?\])?$/.exec(selector)
    if (!match) return false
    if (match[1] && el.tagName !== match[1].toUpperCase()) return false
    if (match[2] && !(match[2] in el.attrs)) return false
    if (match[3] !== undefined && el.attrs[match[2]] !== match[3]) return false
    return true
  }
  const sidebar = node({ root: true }) // the sidebar container: everything below it is "in the document"
  const buildHeader = ({ wide = true, searchExpanded = false } = {}) => {
    const header = node({ attrs: { 'data-sidebar-workspace-header': '' } })
    if (wide) {
      header.appendChild(node({ tag: 'SPAN', attrs: { class: 'sectionLabel' } }))
      const searchSlot = node({ attrs: { 'data-search-slot': '' } })
      const search = node({ attrs: { class: 'search' } })
      search.appendChild(node({ tag: 'BUTTON', attrs: { 'aria-expanded': searchExpanded ? 'true' : 'false', 'aria-label': 'search' } }))
      search.appendChild(node({ tag: 'INPUT', attrs: { type: 'text' } }))
      searchSlot.appendChild(search)
      header.appendChild(searchSlot)
    }
    const actions = node({ attrs: { class: 'headerActions' } })
    actions.appendChild(node({ tag: 'BUTTON', attrs: { 'aria-label': 'add-workspace' } }))
    header.appendChild(actions)
    return header
  }
  const mountHeader = (header) => {
    for (const child of [...sidebar.childNodes]) sidebar.removeChild(child)
    sidebar.appendChild(header)
    return header
  }
  let header = mountHeader(buildHeader())
  // A leftover from a previous plugin lifetime must not survive the first sync.
  const staleSlot = node({ tag: 'SPAN', attrs: { 'data-session-hide-slot': '' } })
  header.insertBefore(staleSlot, header.querySelector('[data-search-slot]'))
  globalThis.document = {
    querySelector: (selector) => sidebar.querySelector(selector),
    createElement: (tag) => node({ tag: tag.toUpperCase() }),
    getElementById: () => null,
  }
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = () => {}
  globalThis.setTimeout = (fn, ms) => { const id = ++timerSeq; timers.set(id, { fn, ms }); return id }
  globalThis.clearTimeout = (id) => { timers.delete(id) }
  const runTimers = () => { for (const [id, timer] of [...timers]) { timers.delete(id); timer.fn() } }
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; this.observed = []; mutationObservers.add(this) }
    observe(target, options) { this.observed.push({ target, options }) }
    disconnect() { this.observed = []; mutationObservers.delete(this) }
  }
  const fireMutations = (target) => {
    for (const observer of [...mutationObservers]) {
      if (target === undefined || observer.observed.some((entry) => entry.target === target)) observer.callback()
    }
  }
  const storage = new Map()
  globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)) },
    removeItem: (key) => { storage.delete(key) },
  }
  const slotIn = (scope) => scope.querySelector('[data-session-hide-slot]')
  const allSlots = () => [...sidebar.querySelectorAll('[data-session-hide-slot]')]

  // Fake react / react-dom / store --------------------------------------------------
  const PORTAL = Symbol('portal')
  const react = createReact(PORTAL)
  const storeModule = createStoreModule()
  const fakeRequire = (id) => {
    if (id === 'react') return react.React
    if (id === 'react-dom') return { createPortal: (children, container) => ({ type: PORTAL, props: { children, container } }) }
    if (id === '@deepseek-ai/dsh-client-store') return storeModule
    if (id === 'react/jsx-runtime' || id === 'react-dom/client' || id === '@deepseek-ai/cordis' || id === 'zod') return {}
    throw new Error(`module not in baseline allowlist: ${id}`)
  }
  const registrations = []
  globalThis.window.__ModuleLoader__ = { load: (registration) => registrations.push(registration) }
  await import(pathToFileURL(path.join(bundle, 'client.js')).href)

  checkH('client.js registers exactly one module', registrations.length === 1, String(registrations.length))
  const registration = registrations[0]
  checkH('registered module id equals package name', registration?.id === pkg.name, registration?.id)
  const plugin = registration.factory(fakeRequire)
  checkH('plugin.inject is exactly [slots, locale]', eq(plugin.inject, ['slots', 'locale']), JSON.stringify(plugin.inject))
  checkH('plugin.apply is a function', typeof plugin.apply === 'function')

  // Scenario 1: normal attach, migration, toggle, component, dispose ----------------
  storage.set('dsh.plugin.session-hide.v1', JSON.stringify({ hidden: ['old-1', 'old-2'] }))
  const env = createContext({ filter: 'show', archived: 75 })
  plugin.apply(env.ctx)
  const overlayEntry = env.registered.slots.find((entry) => entry.options.name === 'shell.overlay')
  const face = overlayEntry.options.inject()

  const localeRegistration = env.registered.locale[0]
  const withoutMeta = (dict) => Object.fromEntries(Object.entries(dict).filter(([key]) => key !== 'meta'))
  checkH('locale registered once under session-hide', env.registered.locale.length === 1 && localeRegistration?.ns === 'session-hide')
  checkH('client zh dictionary equals locale/zh.json (minus meta)', eq(localeRegistration.dicts.zh, withoutMeta(zhJson)))
  checkH('client en dictionary equals locale/en.json (minus meta)', eq(localeRegistration.dicts.en, withoutMeta(enJson)))
  checkH('v1 key dsh.plugin.session-hide.v1 is removed on apply and never rewritten', !storage.has('dsh.plugin.session-hide.v1'))
  checkH('first enable hides visible archived rows once (show → default) and records the migration flag',
    env.filterCalls.length === 1 && env.filterCalls[0] === 'default' && storage.get('dsh.plugin.session-archived-toggle.v1') === JSON.stringify({ migrated: true }),
    JSON.stringify(env.filterCalls))
  checkH('plugin never writes dsh.workspace.view.v5 itself (only the built-in store persists it)',
    !clientSource.includes('localStorage.setItem') && storage.get('dsh.workspace.view.v5') !== null)
  checkH('pressed state mirrors the live built-in filter (default after migration)', face.filterSource.getSnapshot() === 'default')
  checkH('shell.overlay entry: id session-hide.archived-toggle, locale session-hide, inject face',
    overlayEntry?.options.id === 'session-hide.archived-toggle' && overlayEntry.options.locale === 'session-hide'
    && typeof face.toggle === 'function' && typeof face.filterSource.subscribe === 'function')
  checkH('no contextMenus / contextMenu.icon registrations remain', env.registered.slots.every((entry) => entry.options.name === 'shell.overlay'))

  let notified = 0
  const unsubscribeFace = face.filterSource.subscribe(() => { notified += 1 })
  face.toggle()
  checkH('click while hidden applies the visible mode only', eq(env.filterCalls, ['default', 'only']) && env.view.getSnapshot().archivedFilter === 'only')
  checkH('pressed state and subscribers follow the built-in store change', face.filterSource.getSnapshot() === 'only' && notified >= 1)
  face.toggle()
  checkH('click while visible applies default', eq(env.filterCalls, ['default', 'only', 'default']) && face.filterSource.getSnapshot() === 'default')
  env.view.actions.setArchivedFilter('show') // user picks 全部对话 in the built-in menu
  checkH('built-in menu change (show) is reflected as pressed', face.filterSource.getSnapshot() === 'show')
  face.toggle()
  checkH('click from a built-in show state returns to default', env.view.getSnapshot().archivedFilter === 'default')
  unsubscribeFace()

  // Component -------------------------------------------------------------------------
  const Component = overlayEntry.Component
  const useWorkspaces = (selector) => selector({ archivedSessionIds: Array.from({ length: env.archived }, (_, index) => `a${index}`) })
  const t = env.ctx.locale.bind('session-hide')
  const render = () => react.render(Component, { filterSource: face.filterSource, toggle: face.toggle, useWorkspaces, t })
  const portalOf = (tree) => react.find(tree, (candidate) => candidate?.type === PORTAL)
  const buttonOf = (tree) => react.find(tree, (candidate) => candidate?.type === 'button')
  const styleOf = (tree) => react.find(tree, (candidate) => candidate?.type === 'style')?.props.children ?? ''

  let tree = render()
  let slot = slotIn(header)
  let portal = portalOf(tree)
  let button = buttonOf(tree)
  const searchSlot = header.querySelector('[data-search-slot]')
  checkH('a slot marked data-session-hide-slot is inserted into the header directly before the search area and is the only one (stale duplicate removed)',
    !!slot && slot !== staleSlot && slot.parentElement === header && slot.nextSibling === searchSlot && slot.getAttribute('data-session-hide-slot') === ''
      && !staleSlot.isConnected && allSlots().length === 1,
    slot ? `nextSibling=${slot.nextSibling?.attrs?.class} staleConnected=${staleSlot.isConnected}` : 'no slot')
  checkH('the visible slot is a right-aligned flex box that fills the free space (so the search slot\'s auto margin gets none)',
    slot?.style.display === 'flex' && slot.style.flex === '1 1 auto' && slot.style.minWidth === '0' && slot.style.justifyContent === 'flex-end' && slot.style.alignItems === 'center',
    JSON.stringify(slot?.style))
  checkH('the button is portalled into that slot (createPortal target === slot) and is its only rendered control',
    portal?.props.container === slot && !!button && button.props.className === 'session-hide-toggle-button')
  checkH('no coordinate positioning: the button carries no inline left/top style (layout is the header\'s flex + gap)',
    button.props.style === undefined && !/left|top|position/.test(JSON.stringify(button.props)))
  checkH('hidden state: fixed aria-label, aria-pressed false, tooltip names the archived count, no numeric badge',
    button?.props['aria-label'] === '已归档会话' && button.props['aria-pressed'] === 'false' && button.props.title === '显示已归档会话（75 个）'
    && react.find(tree, (candidate) => candidate?.type === 'span' && /^\d/.test(String(candidate.props?.children))) === undefined)
  const buttonRule = /\.session-hide-toggle-button\{([^}]*)\}/.exec(styleOf(tree))?.[1] ?? ''
  const focusRule = /\.session-hide-toggle-button:focus-visible\{([^}]*)\}/.exec(styleOf(tree))?.[1] ?? ''
  const hoverRule = /\.session-hide-toggle-button:not\(\[aria-pressed="true"\]\):hover\{([^}]*)\}/.exec(styleOf(tree))?.[1] ?? ''
  checkH('style matches the host header icon buttons: 28×28 box, 8px radius, no border/padding, transparent, secondary label colour, no own spacing (header gap provides it)',
    /width:28px/.test(buttonRule) && /height:28px/.test(buttonRule) && /border-radius:8px/.test(buttonRule) && /border:none/.test(buttonRule)
    && /padding:0/.test(buttonRule) && /background:transparent/.test(buttonRule) && /color:var\(--dsw-alias-label-secondary\)/.test(buttonRule)
    && /margin:0/.test(buttonRule), buttonRule)
  checkH('style matches the host hover and focus rules and uses only --dsw-alias-* tokens',
    /background:var\(--dsw-alias-interactive-bg-hover\)/.test(hoverRule) && /outline:2px solid var\(--dsw-alias-state-business-primary\)/.test(focusRule)
    && /outline-offset:-2px/.test(focusRule) && !/var\(--(?!dsw-alias-)/.test(styleOf(tree)), `${hoverRule} | ${focusRule}`)
  checkH('glyph is 16px like the neighbouring header buttons', react.find(tree, (candidate) => candidate?.props?.id === 'dsw-icon-archive-outline-regular')?.props.size === 16)
  button.props.onClick()
  tree = render()
  button = buttonOf(tree)
  checkH('click shows archived rows: aria-pressed true, tooltip 隐藏已归档会话（75 个）, no badge, filter only, same slot',
    button?.props['aria-pressed'] === 'true' && button.props.title === '隐藏已归档会话（75 个）' && env.view.getSnapshot().archivedFilter === 'only'
    && portalOf(tree)?.props.container === slot)
  button.props.onClick()
  tree = render()
  checkH('click again hides archived rows: filter default', env.view.getSnapshot().archivedFilter === 'default' && !!buttonOf(tree))

  // Expanded search: the button is not rendered --------------------------------------
  header.querySelector('button[aria-label="search"]').setAttribute('aria-expanded', 'true')
  fireMutations(header)
  checkH('search expanded: button not rendered and the slot is display:none (no width taken from the expanded search)', portalOf(render()) === undefined && allSlots().length === 1 && slotIn(header).style.display === 'none')
  header.querySelector('button[aria-label="search"]').setAttribute('aria-expanded', 'false')
  fireMutations(header)
  checkH('search collapsed again: button is back in the same slot, slot display:flex again', portalOf(render())?.props.container === slotIn(header) && slotIn(header).style.display === 'flex')

  // Host re-orders the header's children: the slot must move back before the search area ----------
  header.insertBefore(slotIn(header), header.querySelector('[data-search-slot]').nextSibling)
  checkH('precondition: the slot was moved behind the search area', slotIn(header).nextElementSibling !== header.querySelector('[data-search-slot]'))
  fireMutations(header)
  checkH('sync re-positions the slot right before the search area (nextElementSibling === anchor)', slotIn(header)?.nextElementSibling === header.querySelector('[data-search-slot]'))

  // Collapsed rail: header without the inline search ---------------------------------
  header = mountHeader(buildHeader({ wide: false }))
  fireMutations(sidebar)
  const railTree = render()
  checkH('collapsed rail: the slot is removed and nothing is rendered', railTree === null && allSlots().length === 0,
    JSON.stringify({ rendered: railTree === null ? 'null' : typeof railTree, slots: allSlots().length, buttons: header.querySelectorAll('button').length, input: !!header.querySelector('input[type="text"]'), observers: [...mutationObservers].map((o) => o.observed.map((e) => e.target.attrs)) }))
  header = mountHeader(buildHeader())
  fireMutations(sidebar)
  tree = render()
  slot = slotIn(header)
  checkH('wide again: the slot is re-inserted before the search area and the button is portalled into it',
    !!slot && slot.nextSibling === header.querySelector('[data-search-slot]') && portalOf(tree)?.props.container === slot)

  // Header replaced inside the same parent (HMR): parent observer re-inserts ----------
  header = mountHeader(buildHeader())
  checkH('after the host replaced the header, the old slot went with it', allSlots().length === 0)
  fireMutations(sidebar)
  tree = render()
  checkH('parent MutationObserver → slot re-inserted into the new header before its search area', portalOf(tree)?.props.container === slotIn(header) && slotIn(header)?.nextSibling === header.querySelector('[data-search-slot]'))

  // Header replaced without any notification: the heartbeat re-inserts ------------------
  header = mountHeader(buildHeader())
  checkH('heartbeat is running (one armed timer) and the slot is gone until it fires', timers.size === 1 && [...timers.values()][0].ms === 500 && allSlots().length === 0)
  runTimers()
  tree = render()
  checkH('heartbeat → slot re-inserted and heartbeat re-armed', portalOf(tree)?.props.container === slotIn(header) && timers.size === 1)
  checkH('observers watch the current header and its parent', [...mutationObservers].some((o) => o.observed.some((e) => e.target === header)) && [...mutationObservers].some((o) => o.observed.some((e) => e.target === sidebar)))

  react.unmount()
  checkH('unmount removes the slot from the header, the heartbeat and every observer (no residue)',
    allSlots().length === 0 && timers.size === 0 && mutationObservers.size === 0 && header.childNodes.every((child) => !(SLOT_MARKER in child.attrs)))

  // Second enable: the migration must not force the filter again ---------------------
  storage.delete('dsh.workspace.view.v5') // start the second install from the init filter below, not from the first one's persisted state
  const env2 = createContext({ filter: 'only' })
  plugin.apply(env2.ctx)
  checkH('second enable leaves the built-in filter alone (flag already migrated)', env2.filterCalls.length === 0 && env2.view.getSnapshot().archivedFilter === 'only')
  env2.unload()

  // Resolution guards -----------------------------------------------------------------
  const scenarios = [
    ['ui-workspace not registered yet (empty entries)', createContext({ registered: false }), 'toggle ignored'],
    ['entry without a store', createContext({ registered: false, rawEntries: [{ options: {} }] }), 'toggle ignored'],
    ['store with another persist fingerprint', createContext({ persist: 'dsh.other.v1' }), 'toggle ignored'],
    ['create() throws', createContext({ breakCreate: true }), 'create() failed'],
    ['instance without setArchivedFilter', createContext({ omitActions: true }), 'toggle ignored'],
    ['handle that creates a new instance per call', createContext({ shared: false }), 'not the shared view instance'],
  ]
  for (const [label, scenario, warning] of scenarios) {
    const warningsBefore = consoleWarnings.length
    let applied = true
    try { plugin.apply(scenario.ctx) } catch (error) { applied = false; consoleWarnings.push(['[apply threw]', error.message]) }
    const scenarioFace = scenario.registered.slots.find((entry) => entry.options.name === 'shell.overlay')?.options.inject()
    scenarioFace?.toggle()
    checkH(`guard: ${label} — apply and toggle neither throw nor change any filter; pressed reads default; warned`,
      applied && scenario.filterCalls.length === 0 && scenarioFace?.filterSource.getSnapshot() === 'default'
      && consoleWarnings.slice(warningsBefore).some((args) => String(args.join(' ')).includes(warning)))
    scenario.unload()
  }

  // Re-attach on sidebar.workspaces registration changes (HMR of ui-workspace) ----------
  storage.delete('dsh.plugin.session-archived-toggle.v1') // fresh install: the one-time migration applies again
  storage.delete('dsh.workspace.view.v5')
  const late = createContext({ registered: false })
  plugin.apply(late.ctx)
  const lateFace = late.registered.slots.find((entry) => entry.options.name === 'shell.overlay').options.inject()
  lateFace.toggle()
  checkH('before ui-workspace registers: toggle is ignored with a warning', late.filterCalls.length === 0 && consoleWarnings.some((args) => args.join(' ').includes('toggle ignored')))
  const lateView = late.registerView({ filter: 'only' })
  checkH('once registered, the plugin attaches through slots.subscribe: pressed mirrors only and migration hid it once',
    lateFace.filterSource.getSnapshot() === 'default' && late.filterCalls.length === 1 && lateView.getSnapshot().archivedFilter === 'default')
  lateFace.toggle()
  checkH('toggle works after the late attach', late.filterCalls.at(-1) === 'only' && lateFace.filterSource.getSnapshot() === 'only')
  late.unload()

  // Dispose -----------------------------------------------------------------------------
  const disposal = createContext({ filter: 'default' })
  plugin.apply(disposal.ctx)
  const disposalFace = disposal.registered.slots.find((entry) => entry.options.name === 'shell.overlay').options.inject()
  checkH('plugin subscribes to the shared view store and to the slot registry', disposal.viewSubscribers === 1 && disposal.slotSubscribers === 1)
  disposal.unload()
  checkH('unload runs every ctx.effect disposer exactly once', disposal.disposers.length > 0 && disposal.disposers.every((entry) => entry.calls === 1),
    `${disposal.disposers.filter((entry) => entry.calls === 1).length}/${disposal.disposers.length}`)
  checkH('unload disposes the shell.overlay slots.inject registration', disposal.injected.length === 1 && disposal.registered.slots.every((entry) => entry.unregister.calls === 1))
  checkH('unload releases the view-store and slot-registry subscriptions', disposal.viewSubscribers === 0 && disposal.slotSubscribers === 0)
  const filterCallsBefore = disposal.filterCalls.length
  disposalFace.toggle()
  checkH('toggle after unload only warns; nothing is written or re-attached',
    disposal.filterCalls.length === filterCallsBefore && disposal.viewSubscribers === 0 && consoleWarnings.some((args) => args.join(' ').includes('toggle after unload ignored')))
  checkH('no console.error was produced anywhere in the harness', !consoleWarnings.some((args) => args[0] === '[console.error]'))

  console.warn = originalWarn
  console.error = originalError
  return results

  function createContext({ filter = 'default', archived = 3, registered = true, rawEntries, persist = 'dsh.workspace.view.v5', breakCreate = false, omitActions = false, shared = true } = {}) {
    const env = {
      archived, filterCalls: [], registered: { slots: [], locale: [] }, disposers: [], injected: [],
      slotEntries: new Map(), slotListeners: new Map(), slotSubscribers: 0, viewSubscribers: 0, view: null,
    }
    const list = {
      getSnapshot: () => ({ archivedSessionIds: [], phase: 'ready' }),
      subscribe: () => () => {},
    }
    env.ctx = {
      effect(fn, label) {
        const dispose = fn()
        if (typeof dispose !== 'function') throw new Error(`effect "${label}" must return a disposer`)
        const entry = { label, dispose, calls: 0 }
        env.disposers.push(entry)
        return () => { entry.calls += 1; dispose() }
      },
      locale: {
        register: (ns, dicts) => { env.registered.locale.push({ ns, dicts }); return () => {} },
        bind: (ns) => (key, params) => {
          const entry = env.registered.locale.find((item) => item.ns === ns)
          let template = entry?.dicts.zh[key] ?? key
          if (params) template = template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
          return template
        },
      },
      slots: {
        entries: (key) => env.slotEntries.get(key) ?? [],
        subscribe: (key, fn) => {
          const set = env.slotListeners.get(key) ?? new Set()
          env.slotListeners.set(key, set)
          set.add(fn)
          env.slotSubscribers += 1
          return () => { env.slotSubscribers -= 1; set.delete(fn) }
        },
        inject: (key, callback) => {
          const unregister = callback()
          if (typeof unregister !== 'function') throw new Error(`slots.inject(${key}) callback must return a disposer`)
          const entry = { key, unregister }
          env.injected.push(entry)
          return () => unregister()
        },
        register: (options, Component) => {
          const unregister = { calls: 0 }
          env.registered.slots.push({ options, Component, unregister })
          return () => { unregister.calls += 1 }
        },
      },
      workspaces: { list },
    }
    env.registerView = (options = {}) => {
      const viewFilter = options.filter ?? filter
      const spec = {
        init: () => ({ groupBy: 'workspace', archivedFilter: viewFilter }),
        persist: options.persist ?? persist,
        actions: omitActions || options.omitActions ? {} : { setArchivedFilter(draft, next) { draft.archivedFilter = next; env.filterCalls.push(next) } },
      }
      const handle = storeModule.defineStore(spec)
      const viewInstance = handle.create()
      const rawSubscribe = viewInstance.subscribe
      viewInstance.subscribe = (fn) => { env.viewSubscribers += 1; const unsubscribe = rawSubscribe(fn); return () => { env.viewSubscribers -= 1; unsubscribe() } }
      env.view = viewInstance
      const sharedHandle = shared && options.shared !== false ? { ...handle, create: () => viewInstance } : { ...handle, create: () => handle.create() }
      if (breakCreate || options.breakCreate) sharedHandle.create = () => { throw new Error('boom') }
      env.slotEntries.set('sidebar.workspaces', [{ store: sharedHandle }])
      for (const fn of [...(env.slotListeners.get('sidebar.workspaces') ?? [])]) fn()
      return viewInstance
    }
    if (registered) env.registerView()
    else if (rawEntries) env.slotEntries.set('sidebar.workspaces', rawEntries)
    env.unload = () => {
      for (const entry of env.disposers) { entry.calls += 1; entry.dispose() }
      for (const entry of env.injected) entry.unregister()
    }
    return env
  }
}

function createReact(PORTAL) {
  const slots = []
  let cursor = 0
  let dirty = false
  const effects = []
  const sameDeps = (a, b) => !!a && !!b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  const React = {
    Fragment: Symbol('fragment'),
    createElement(type, props, ...children) {
      return { type, props: { ...(props ?? {}), ...(children.length > 0 ? { children: children.length === 1 ? children[0] : children } : {}) } }
    },
    useState(init) {
      const index = cursor++
      if (!(index in slots)) slots[index] = { value: typeof init === 'function' ? init() : init }
      return [slots[index].value, (value) => {
        const next = typeof value === 'function' ? value(slots[index].value) : value
        if (Object.is(next, slots[index].value)) return
        slots[index].value = next
        dirty = true
      }]
    },
    useRef(init) {
      const index = cursor++
      if (!(index in slots)) slots[index] = { current: init }
      return slots[index]
    },
    useMemo(fn, deps) {
      const index = cursor++
      if (!(index in slots) || !sameDeps(slots[index].deps, deps)) slots[index] = { deps, value: fn() }
      return slots[index].value
    },
    useLayoutEffect(fn, deps) {
      const index = cursor++
      if (!(index in slots) || !sameDeps(slots[index].deps, deps)) {
        effects.push(() => { slots[index]?.cleanup?.(); slots[index] = { deps, cleanup: fn() } })
      }
    },
  }
  React.useEffect = React.useLayoutEffect
  React.useCallback = (fn, deps) => React.useMemo(() => fn, deps)
  React.useSyncExternalStore = (subscribe, getSnapshot) => {
    const index = cursor++
    if (!(index in slots)) slots[index] = { unsubscribe: subscribe(() => {}) }
    return getSnapshot()
  }
  return {
    React,
    render(Component, props) {
      cursor = 0
      dirty = false
      let tree = Component(props)
      for (const effect of effects.splice(0)) effect()
      if (dirty) { cursor = 0; dirty = false; tree = Component(props); for (const effect of effects.splice(0)) effect() }
      return tree
    },
    find(tree, predicate) {
      for (const node of nodes(tree, PORTAL)) if (predicate(node)) return node
      return undefined
    },
    unmount() {
      for (const slot of slots) { slot?.cleanup?.(); slot?.unsubscribe?.() }
    },
  }
}

function* nodes(tree, PORTAL) {
  if (tree === null || tree === undefined || typeof tree !== 'object') return
  if (Array.isArray(tree)) { for (const item of tree) yield* nodes(item, PORTAL); return }
  yield tree
  const children = tree.type === PORTAL ? tree.props.children : tree.props?.children
  yield* nodes(children, PORTAL)
}

function createStoreModule() {
  const createSnapshotStore = (init, options) => {
    let state = init
    const listeners = new Set()
    const store = {
      getSnapshot: () => state,
      subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
      update: (recipe) => { const draft = structuredClone(state); const returned = recipe(draft); store.set(returned === undefined ? draft : returned) },
      set: (next) => {
        state = next
        if (options?.persist?.name && typeof localStorage !== 'undefined') localStorage.setItem(options.persist.name, JSON.stringify(next))
        for (const fn of [...listeners]) fn()
      },
    }
    return store
  }
  const defineStore = (spec) => ({
    spec,
    create(scopeKey) {
      const name = spec.persist === undefined ? undefined : scopeKey === undefined ? spec.persist : `${spec.persist}.${scopeKey}`
      const store = createSnapshotStore(spec.init(), name !== undefined ? { persist: { name } } : undefined)
      if (name !== undefined && typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(name)
        if (raw !== null) store.set(JSON.parse(raw))
      }
      const actions = {}
      for (const key of Object.keys(spec.actions)) actions[key] = (...args) => store.update((draft) => { spec.actions[key](draft, ...args) })
      return { actions, getSnapshot: () => store.getSnapshot(), subscribe: (fn) => store.subscribe(fn), store, clearPersisted() {} }
    },
  })
  return { defineStore, createSnapshotStore }
}
