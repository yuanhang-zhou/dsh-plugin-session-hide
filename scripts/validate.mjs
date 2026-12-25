#!/usr/bin/env node
/**
 * Validation for dsh-plugin-session-hide (v2, archived-sessions toggle).
 * Exit 1 when any check fails.
 *
 *   node dsh-plugin-session-hide/scripts/validate.mjs
 *
 * Part 1 — static: v1 removal, manifest fields, locale parity, require allowlist,
 * forbidden patterns, theme-token-only styles, and that the pure block embedded
 * in client.js is identical to lib/archived-toggle.mjs.
 * Part 2 — behavioral: loads client.js through a fake window.__ModuleLoader__
 * with a fake module table (react + dsh-client-store shims), runs apply() against
 * a fake Cordis context that carries a fake ui-workspace view-store registration,
 * and exercises view-store resolution guards, toggle, pressed-state sync, the
 * one-time migration, the legacy-key cleanup, the button component under a fake
 * DOM (placement, reasons, copy, occlusion poll) and unload cleanup.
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
const BASELINE = new Set(['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-store', '@deepseek-ai/cordis', 'zod'])
check('client.js requires only baseline module-table ids', requires.length > 0 && requires.every((id) => BASELINE.has(id)), requires.join(', '))
check('client.js never requires a Harness Client UI package', !requires.some((id) => id.startsWith('@deepseek-ai/dsh-client-ui-')))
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
check('client.js uses localStorage only for that cleanup (never writes dsh.workspace.view.v5)', eq(localStorageUses, ['removeItem']) && !client.includes("localStorage.setItem"), localStorageUses.join(','))
check('client.js: no document.body.append / second app root', !/document\.body\.append|createRoot\(/.test(client))
check('client.js: no writes to host elements', !/querySelector\([^)]*\)\??\.(classList|style|appendChild|insertBefore|remove\()/g.test(client))

// v2 mechanism and semantics
check('client.js resolves the ui-workspace view store through ctx.slots.entries/subscribe on sidebar.workspaces',
  /ctx\.slots\.entries\(SLOT\)/.test(client) && /ctx\.slots\.subscribe\(SLOT, onChange\)/.test(client) && /const SLOT = 'sidebar\.workspaces'/.test(client))
check('client.js: visible mode is only (captain decision), hidden mode is default',
  /const VISIBLE_MODE = 'only'/.test(client) && /const HIDDEN_MODE = 'default'/.test(client))
check('client.js: hit area is 28px and the overlay entry id is session-hide.archived-toggle',
  /const HIT = 28\b/.test(client) && /const TOGGLE_ID = 'session-hide\.archived-toggle'/.test(client) && /id:\s*TOGGLE_ID\b/.test(client))
check('client.js: button carries aria-pressed and a fixed aria-label',
  /'aria-pressed':\s*pressed \? 'true' : 'false'/.test(client) && /'aria-label':\s*t\('toggle\.label'\)/.test(client))
check('client.js renders no count badge; the archived count (useWorkspaces archivedSessionIds) stays in the tooltip only',
  !/session-hide-toggle-badge|formatCount/.test(client)
  && /useWorkspaces\(\(state\) => \(state\.archivedSessionIds \?\? \[\]\)\.length\)/.test(client)
  && /t\('toggle\.show', \{ n: archivedCount \}\)/.test(client) && /t\('toggle\.hide', \{ n: archivedCount \}\)/.test(client))
check('client.js: re-measure poll scheduled only for the occluded reason',
  /next\.reason === 'occluded' && recheck === 0/.test(client) && /next\.reason !== 'occluded' && recheck !== 0/.test(client))
check('client.js: expected failures go to console.warn, none to console.error', /console\.warn\('session-hide:'/.test(client) && !/console\.error/.test(client))
check('client.js: shell.overlay entry registered with the new id', /ctx\.slots\.inject\('shell\.overlay'/.test(client) && /name:\s*'shell\.overlay'/.test(client))
check('client.js: anchored on [data-sidebar-workspace-header]', client.includes('[data-sidebar-workspace-header]'))
check('client.js: styles use only --dsw-alias-* tokens and literal px', !/var\(--(?!dsw-alias-)/.test(client) && !/#[0-9a-fA-F]{6}\b|rgba?\(/.test(client))

const zhJson = JSON.parse(read('locale/zh.json'))
const enJson = JSON.parse(read('locale/en.json'))
const expectedKeys = ['meta', 'toggle.hide', 'toggle.label', 'toggle.show']
check('locale zh/en have exactly meta + toggle.label/show/hide', eq(Object.keys(zhJson).sort(), expectedKeys) && eq(Object.keys(enJson).sort(), expectedKeys), JSON.stringify(Object.keys(zhJson)))
check('locale meta.title / meta.description present in zh and en',
  [zhJson, enJson].every((dict) => typeof dict.meta?.title === 'string' && typeof dict.meta?.description === 'string'))
check('locale copy no longer mentions hide/restore of the v1 feature', !/restore|恢复|隐藏会话/.test(JSON.stringify([zhJson, enJson])))
check('README describes the toggle and not the v1 menu action', /archived/i.test(read('README.md')) && !/隐藏会话.*菜单|context menu.*hide/i.test(read('README.md')))
const otherSources = ['lib/archived-toggle.mjs', 'test/archived-toggle.test.mjs', 'locale/zh.json', 'locale/en.json', 'README.md']
  .map((file) => [file, read(file)]).filter(([, text]) => /hide-set|hideSet|hide_set/.test(text)).map(([file]) => file)
check('no hide-set references remain in lib/scripts/test/locale/README', otherSources.length === 0, otherSources.join(', '))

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

  // Fake DOM -----------------------------------------------------------------
  let header = null
  let layer = null
  let occluded = false
  const windowListeners = new Map()
  const timers = new Map()
  let timerSeq = 0
  const element = ({ tag = 'DIV', rect = {}, attrs = {}, children = [], offsetParent = null, id = null }) => {
    const box = { left: 0, top: 0, width: 0, height: 0, ...rect }
    box.right = box.left + box.width
    box.bottom = box.top + box.height
    const el = {
      tagName: tag, attrs, children, offsetParent, id, firstElementChild: children[0] ?? null,
      getBoundingClientRect: () => ({ ...box }),
      getAttribute: (name) => (name in attrs ? attrs[name] : null),
      hasAttribute: (name) => name in attrs,
      querySelector: (selector) => query(children, selector),
      contains: (node) => node === el || children.some((child) => child.contains(node)),
    }
    return el
  }
  const query = (nodes, selector) => {
    for (const node of nodes) {
      if (matches(node, selector)) return node
      const nested = query(node.children, selector)
      if (nested) return nested
    }
    return null
  }
  const matches = (el, selector) => {
    const match = /^([a-zA-Z]+)?(?:\[([a-zA-Z-]+)(?:="([^"]*)")?\])?$/.exec(selector)
    if (!match) return false
    if (match[1] && el.tagName !== match[1].toUpperCase()) return false
    if (match[2] && !(match[2] in el.attrs)) return false
    if (match[3] !== undefined && el.attrs[match[2]] !== match[3]) return false
    return true
  }
  const wideHeader = () => element({
    rect: { left: 0, top: 0, width: 280, height: 36 },
    children: [
      element({ tag: 'SPAN', rect: { left: 12, top: 8, width: 48, height: 20 } }),
      element({ tag: 'BUTTON', rect: { left: 176, top: 4, width: 28, height: 28 }, attrs: { 'aria-expanded': 'false' } }),
      element({ tag: 'INPUT', attrs: { type: 'text' } }),
    ],
  })
  const railHeader = () => element({
    rect: { left: 0, top: 0, width: 56, height: 36 },
    children: [element({ tag: 'BUTTON', rect: { left: 20, top: 4, width: 28, height: 28 } })],
  })
  header = wideHeader()
  layer = element({ rect: { left: 0, top: 0, width: 1280, height: 800 } })
  globalThis.window = {
    innerWidth: 1280, innerHeight: 800,
    addEventListener: (type, fn) => windowListeners.set(type, [...(windowListeners.get(type) ?? []), fn]),
    removeEventListener: (type, fn) => windowListeners.set(type, (windowListeners.get(type) ?? []).filter((item) => item !== fn)),
  }
  globalThis.document = {
    querySelector: (selector) => (selector === '[data-sidebar-workspace-header]' ? header : selector === '[data-shell-overlay]' ? layer : null),
    getElementById: () => null,
    elementFromPoint: () => (occluded ? element({}) : header),
  }
  globalThis.getComputedStyle = () => ({ visibility: 'visible' })
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = () => {}
  globalThis.setTimeout = (fn, ms) => { const id = ++timerSeq; timers.set(id, { fn, ms }); return id }
  globalThis.clearTimeout = (id) => { timers.delete(id) }
  const fire = (type) => { for (const fn of [...(windowListeners.get(type) ?? [])]) fn() }
  const storage = new Map()
  globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)) },
    removeItem: (key) => { storage.delete(key) },
  }

  // Fake react (hooks recorded per slot; layout effects run right after render) ----
  const react = createReact()
  const storeModule = createStoreModule()
  const ALLOWED = new Set(['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-store', '@deepseek-ai/cordis', 'zod'])
  const fakeRequire = (id) => {
    if (id === 'react') return react.React
    if (id === '@deepseek-ai/dsh-client-store') return storeModule
    if (ALLOWED.has(id)) return {}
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

  // Scenario 1: normal attach, migration, toggle, sync, component, dispose ---------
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
  checkH('shell.overlay entry sorts below popups (negative order)', overlayEntry?.options.order === -10, String(overlayEntry?.options.order))
  checkH('no contextMenus / contextMenu.icon registrations remain', env.registered.slots.every((entry) => entry.options.name === 'shell.overlay'))

  // Toggle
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

  // Component -------------------------------------------------------------------
  const Component = overlayEntry.Component
  const useWorkspaces = (selector) => selector({ archivedSessionIds: Array.from({ length: env.archived }, (_, index) => `a${index}`) })
  const t = env.ctx.locale.bind('session-hide')
  const render = () => react.render(Component, { filterSource: face.filterSource, toggle: face.toggle, useWorkspaces, t })
  const buttonOf = (tree) => react.find(tree, (node) => node.type === 'button')
  const wrapperOf = (tree) => react.find(tree, (node) => node.props?.['data-session-hide-toggle'] !== undefined)
  const numericTextOf = (tree) => react.find(tree, (node) => node.type === 'span' && /^\d/.test(String(node.props?.children)))

  header = wideHeader()
  let tree = render()
  let wrapper = wrapperOf(tree)
  let button = buttonOf(tree)
  checkH('wide sidebar: 28×28 box placed 4px left of the search button (search.left 176 → box left 144, top 4)',
    wrapper?.props.style.display === 'block' && wrapper.props.style.width === 28 && wrapper.props.style.height === 28
    && wrapper.props.style.left === 144 && wrapper.props.style.top === 4, JSON.stringify(wrapper?.props.style))
  checkH('hidden state: fixed aria-label, aria-pressed false, title names the archived count, no numeric badge rendered',
    button?.props['aria-label'] === '已归档会话' && button.props['aria-pressed'] === 'false'
    && button.props.title === '显示已归档会话（75 个）' && numericTextOf(tree) === undefined)
  checkH('style sheet only uses --dsw-alias-* tokens', !/var\(--(?!dsw-alias-)/.test(react.find(tree, (node) => node.type === 'style')?.props.children ?? ''))
  button.props.onClick()
  tree = render()
  button = buttonOf(tree)
  checkH('click shows archived rows: aria-pressed true, title 隐藏已归档会话（75 个）, still no numeric badge, filter only',
    button?.props['aria-pressed'] === 'true' && button.props.title === '隐藏已归档会话（75 个）' && numericTextOf(tree) === undefined
    && env.view.getSnapshot().archivedFilter === 'only' && button.props['aria-label'] === '已归档会话')
  button.props.onClick()
  tree = render()
  checkH('click again hides archived rows: filter default', env.view.getSnapshot().archivedFilter === 'default' && numericTextOf(tree) === undefined)

  header = railHeader()
  fire('resize')
  tree = render()
  checkH('collapsed rail: button not rendered (reason rail), no poll scheduled', buttonOf(tree) === undefined && wrapperOf(tree)?.props.style.display === 'none' && timers.size === 0)
  header = wideHeader()
  fire('resize')
  checkH('wide again: button returns', buttonOf(render()) !== undefined)
  header.children[1].attrs['aria-expanded'] = 'true'
  fire('resize')
  checkH('search expanded: button not rendered', buttonOf(render()) === undefined)
  header.children[1].attrs['aria-expanded'] = 'false'
  fire('resize')
  occluded = true
  fire('resize')
  tree = render()
  checkH('covered by an overlay: button not rendered and a 250ms re-measure poll is scheduled', buttonOf(tree) === undefined && timers.size === 1 && [...timers.values()][0].ms === 250)
  occluded = false
  fire('resize')
  tree = render()
  checkH('overlay gone: button returns and the poll is cancelled', buttonOf(tree) !== undefined && timers.size === 0)
  const narrow = wideHeader()
  narrow.children[1].getBoundingClientRect = () => ({ left: 70, top: 4, width: 28, height: 28, right: 98, bottom: 32 })
  header = narrow
  fire('resize')
  checkH('not enough room between title and search: button not rendered (reason space), no poll', buttonOf(render()) === undefined && timers.size === 0)
  header = wideHeader()
  fire('resize')
  react.unmount()
  checkH('unmount removes the window resize listener', (windowListeners.get('resize') ?? []).length === 0)

  // Second enable: the migration must not force the filter again ---------
  const beforeSecond = storage.get('dsh.workspace.view.v5')
  env.view.actions.setArchivedFilter('only') // the user chose 仅显示已归档 through the built-in menu
  const env2 = createContext({ filter: 'only' })
  plugin.apply(env2.ctx)
  checkH('second enable leaves the built-in filter alone (flag already migrated)', env2.filterCalls.length === 0 && env2.view.getSnapshot().archivedFilter === 'only' && beforeSecond !== undefined)

  // Resolution guards ------------------------------------------------------------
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

  // Re-attach on sidebar.workspaces registration changes (HMR of ui-workspace) --------
  storage.delete('dsh.plugin.session-archived-toggle.v1') // fresh install: the one-time migration applies again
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

  // Dispose ---------------------------------------------------------------------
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

function createReact() {
  const slots = []
  let cursor = 0
  let dirty = false
  const effects = []
  const sameDeps = (a, b) => !!a && !!b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  const React = {
    createElement(type, props, ...children) {
      return { type, props: { ...(props ?? {}), ...(children.length > 0 ? { children: children.length === 1 ? children[0] : children } : {}) } }
    },
    useState(init) {
      const index = cursor++
      if (!(index in slots)) slots[index] = { value: typeof init === 'function' ? init() : init }
      return [slots[index].value, (value) => { slots[index].value = typeof value === 'function' ? value(slots[index].value) : value; dirty = true }]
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
      for (const node of nodes(tree)) if (predicate(node)) return node
      return undefined
    },
    unmount() {
      for (const slot of slots) { slot?.cleanup?.(); slot?.unsubscribe?.() }
    },
  }
}

function* nodes(tree) {
  if (tree === null || tree === undefined || typeof tree !== 'object') return
  if (Array.isArray(tree)) { for (const item of tree) yield* nodes(item); return }
  yield tree
  yield* nodes(tree.props?.children)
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
