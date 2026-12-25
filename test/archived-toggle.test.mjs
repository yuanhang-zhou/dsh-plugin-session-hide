import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  VIEW_PERSIST, HIDDEN_MODE, VISIBLE_MODE, HIT, MIGRATION_KEY,
  archivedVisible, nextFilter, migrationPlan, normalizeMigrated, resolveViewStore, decidePlacement,
} from '../lib/archived-toggle.mjs'

test('constants: built-in fingerprint, only/default modes, 28px hit area, plugin-owned migration key', () => {
  assert.equal(VIEW_PERSIST, 'dsh.workspace.view.v5')
  assert.equal(HIDDEN_MODE, 'default')
  assert.equal(VISIBLE_MODE, 'only')
  assert.equal(HIT, 28)
  assert.equal(MIGRATION_KEY, 'dsh.plugin.session-archived-toggle.v1')
})

test('archivedVisible / nextFilter: any non-default filter counts as visible', () => {
  assert.equal(archivedVisible('default'), false)
  assert.equal(archivedVisible('show'), true)
  assert.equal(archivedVisible('only'), true)
  assert.equal(archivedVisible(undefined), false)
  assert.equal(nextFilter('default'), 'only')
  assert.equal(nextFilter(undefined), 'only')
  assert.equal(nextFilter('show'), 'default')
  assert.equal(nextFilter('only'), 'default')
})

test('migrationPlan: first enable hides archived rows when visible, then never forces again', () => {
  assert.deepEqual(migrationPlan(false, 'show'), { filter: 'default', mark: true })
  assert.deepEqual(migrationPlan(false, 'only'), { filter: 'default', mark: true })
  assert.deepEqual(migrationPlan(false, 'default'), { filter: null, mark: true })
  assert.deepEqual(migrationPlan(true, 'show'), { filter: null, mark: false })
  assert.deepEqual(migrationPlan(undefined, 'only'), { filter: 'default', mark: true })
})

test('normalizeMigrated accepts only a real boolean true', () => {
  assert.equal(normalizeMigrated(true), true)
  assert.equal(normalizeMigrated('true'), false)
  assert.equal(normalizeMigrated(1), false)
  assert.equal(normalizeMigrated(undefined), false)
})

function sharedHandle(store) {
  const handle = { spec: { persist: VIEW_PERSIST }, create: () => store }
  return handle
}

test('resolveViewStore: the shared ui-workspace instance is returned', () => {
  const store = { getSnapshot: () => ({ archivedFilter: 'default' }), subscribe: () => () => {}, actions: { setArchivedFilter() {} } }
  const result = resolveViewStore([{ store: sharedHandle(store) }])
  assert.equal(result.instance, store)
  assert.equal(result.reason, null)
})

test('resolveViewStore: empty or missing entries are refused without throwing', () => {
  assert.deepEqual(resolveViewStore([]), { instance: null, reason: 'empty' })
  assert.deepEqual(resolveViewStore(undefined), { instance: null, reason: 'empty' })
})

test('resolveViewStore: entries without a usable store are skipped', () => {
  assert.deepEqual(resolveViewStore([{}]), { instance: null, reason: 'no-store' })
  assert.deepEqual(resolveViewStore([{ store: { spec: { persist: VIEW_PERSIST } } }]), { instance: null, reason: 'no-store' })
})

test('resolveViewStore: a store with another persist fingerprint is refused', () => {
  const other = { ...sharedHandle({}), spec: { persist: 'dsh.something.else' } }
  assert.deepEqual(resolveViewStore([{ store: other }]), { instance: null, reason: 'persist-mismatch' })
  assert.deepEqual(resolveViewStore([{ store: { create: () => ({}) } }]), { instance: null, reason: 'persist-mismatch' })
})

test('resolveViewStore: a throwing create() is reported through warn and skipped', () => {
  const warnings = []
  const handle = { spec: { persist: VIEW_PERSIST }, create() { throw new Error('boom') } }
  const result = resolveViewStore([{ store: handle }], { warn: (...args) => warnings.push(args) })
  assert.deepEqual(result, { instance: null, reason: 'create-failed' })
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0][0], 'view store create() failed:')
})

test('resolveViewStore: an instance without the needed members is refused', () => {
  const store = { getSnapshot: () => ({ archivedFilter: 'default' }), subscribe: () => () => {}, actions: {} }
  assert.deepEqual(resolveViewStore([{ store: sharedHandle(store) }]), { instance: null, reason: 'incomplete' })
  assert.deepEqual(resolveViewStore([{ store: sharedHandle(null) }]), { instance: null, reason: 'incomplete' })
})

test('resolveViewStore: a handle that creates a fresh instance per call is not shared', () => {
  const warnings = []
  const make = () => ({ getSnapshot: () => ({ archivedFilter: 'default' }), subscribe: () => () => {}, actions: { setArchivedFilter() {} } })
  const handle = { spec: { persist: VIEW_PERSIST }, create: make }
  const result = resolveViewStore([{ store: handle }], { warn: (...args) => warnings.push(args) })
  assert.deepEqual(result, { instance: null, reason: 'not-shared' })
  assert.equal(warnings[0][0], 'sidebar.workspaces store is not the shared view instance')
})

test('resolveViewStore: scans past unrelated entries and accepts the first shared one', () => {
  const store = { getSnapshot: () => ({ archivedFilter: 'only' }), subscribe: () => () => {}, actions: { setArchivedFilter() {} } }
  const result = resolveViewStore([{ store: { create: () => ({}) } }, { store: sharedHandle(store) }])
  assert.equal(result.instance, store)
})

const placed = { header: true, layer: true, wide: true, searchExpanded: false, leftLimit: 64, rightEdge: 172, coverInside: true, search: { top: 4, height: 28 }, layerRect: { left: 0, top: 0 } }

test('decidePlacement: 28px box ends 4px left of the search button, vertically centred on it', () => {
  assert.deepEqual(decidePlacement(placed), { placement: { left: 144, top: 4 } })
  const offset = decidePlacement({ ...placed, search: { top: 10, height: 32 }, layerRect: { left: 100, top: 50 } })
  assert.deepEqual(offset, { placement: { left: 44, top: -38 } })
})

test('decidePlacement: every hiding condition has its own reason', () => {
  assert.deepEqual(decidePlacement({ ...placed, header: false }), { reason: 'no-anchor' })
  assert.deepEqual(decidePlacement({ ...placed, layer: false }), { reason: 'no-anchor' })
  assert.deepEqual(decidePlacement({ ...placed, wide: false }), { reason: 'rail' })
  assert.deepEqual(decidePlacement({ ...placed, searchExpanded: true }), { reason: 'search' })
  assert.deepEqual(decidePlacement({ ...placed, rightEdge: 64 + 27 }), { reason: 'space' })
  assert.deepEqual(decidePlacement({ ...placed, rightEdge: 64 + 28 }), { placement: { left: 64, top: 4 } })
  assert.deepEqual(decidePlacement({ ...placed, coverInside: false }), { reason: 'occluded' })
})
