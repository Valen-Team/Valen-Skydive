import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as prefs from '../desktop/app-preferences.mjs'
import { matchAppPolicy } from '../desktop/app-policy.mjs'

const { appPreferences, runPrefsCommand } = prefs

// Exercise the actual native slash-command handler, with the real on-disk
// preference store and a local dialog double. No desktop sharing is enabled.
const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8')
const start = main.indexOf('async function managePreferences(text)')
const end = main.indexOf('\nasync function manageMcp(', start)
assert.ok(start >= 0 && end > start)
// If the settings disclosure helper is present, exercise the actual helper
// along with the slash handler. On older revisions only the raw snapshot is
// sent. Both use the same preference store and neither should share data.
const helperStart = main.indexOf('function preferenceBindingOptions(')
const helperEnd = main.indexOf('function currentPreferenceRecipient(', helperStart)
const hasDisclosure = helperStart >= 0 && helperEnd > helperStart
const disclosureHelpers = hasDisclosure ? main.slice(helperStart, helperEnd) : ''
if (hasDisclosure) assert.equal(typeof prefs.preferencePanelSnapshot, 'function')

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-prefs-command-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const preferences = appPreferences(dir)
  const dialogs = []
  const events = []
  const session = { task: null, config: { desktop: false, mode: 'local', brain: 'single' } }
  let active = { id: 7, app: 'Fixture Editor' }
  let approve = () => 1
  const context = {
    activeApplication: () => active,
    session,
    dialog: {
      async showMessageBox(_win, options) {
        dialogs.push(options)
        return { response: approve(options) }
      },
    },
    win: {},
    runPrefsCommand,
    preferences,
    preferencePanelSnapshot: prefs.preferencePanelSnapshot,
    currentPreferenceRecipient: () => null,
    control: null,
    selecting: false,
    sharedLive: false,
    trayController: null,
    matchAppPolicy,
    appPolicyStore: null,
    send: (op, payload) => events.push({ op, payload }),
  }
  const call = new Function(...Object.keys(context), disclosureHelpers + main.slice(start, end) + '; return managePreferences;')(...Object.values(context))
  return {
    dir, preferences, dialogs, events, session, call,
    setActive: (value) => { active = value },
    setApprove: (fn) => { approve = fn },
    persisted: () => appPreferences(dir).list('Fixture Editor'),
  }
}

test('/prefs list displays app and global notes without modifying storage', async (t) => {
  const f = fixture(t)
  f.preferences.add({ app: 'Fixture Editor', note: 'Keep headings short' })
  f.preferences.add({ app: 'Other Editor', note: 'Different application' })
  f.preferences.add({ scope: 'global', note: 'Use plain language' })
  const path = join(f.dir, 'app-preferences.json')
  const original = readFileSync(path)
  for (const command of ['/prefs', '/prefs list', '/prefs list app', '/prefs list all', '/prefs global list']) {
    await f.call(command)
    const result = f.dialogs.at(-1)
    assert.equal(result.message, 'Fixture Editor · 1/5 (Global 1/12)')
    assert.equal(result.detail, '1. Keep headings short\nG1. Use plain language')
    assert.deepEqual(readFileSync(path), original)
  }
  assert.equal(f.dialogs.length, 5, 'listing never needs extra confirmation')
  assert.deepEqual(f.events, [], 'no mutation broadcast for read-only commands')
  f.preferences.clear({ scope: 'all', app: 'Fixture Editor' })
  await f.call('/prefs list')
  assert.equal(f.dialogs.at(-1).message, 'Fixture Editor · 0/5 (Global 0/12)')
  assert.equal(f.dialogs.at(-1).detail, '/prefs add …')
})

test('confirmed changes persist once and finish with an accurate result dialog', async (t) => {
  const f = fixture(t)
  const steps = [
    ['/prefs add Use short headings', ['Use short headings'], [], '1. Use short headings'],
    ['/prefs global add Use plain language', ['Use short headings'], ['Use plain language'], '1. Use short headings\nG1. Use plain language'],
    ['/prefs edit 1 Use clear headings', ['Use clear headings'], ['Use plain language'], '1. Use clear headings\nG1. Use plain language'],
    ['/prefs remove 1', [], ['Use plain language'], 'G1. Use plain language'],
    ['/prefs undo', ['Use clear headings'], ['Use plain language'], '1. Use clear headings\nG1. Use plain language'],
    ['/prefs clear all', [], [], '/prefs add …'],
  ]
  for (const [command, app, global, detail] of steps) {
    const prev = f.dialogs.length, broadcasts = f.events.length
    await f.call(command)
    assert.equal(f.dialogs.length, prev + 2, command)
    assert.deepEqual(f.dialogs[prev].buttons, ['Cancel', 'OK'])
    assert.equal(f.dialogs[prev].defaultId, 0)
    assert.equal(f.dialogs[prev+1].message, `Fixture Editor · ${app.length}/5 (Global ${global.length}/12)`)
    assert.equal(f.dialogs[prev+1].detail, detail)
    assert.deepEqual(f.persisted(), app, command)
    assert.deepEqual(appPreferences(f.dir).listGlobal(), global, command)
    assert.equal(f.events.length, broadcasts + 1)
    assert.equal(f.events.at(-1).op, 'preferencesState')
    assert.deepEqual(f.events.at(-1).payload.app.notes, app)
    assert.deepEqual(f.events.at(-1).payload.global, global)
    if (hasDisclosure) {
      const { disclosure } = structuredClone(f.events.at(-1).payload)
      assert.equal(disclosure.active, false)
      assert.equal(disclosure.reason, 'local-only')
      assert.deepEqual(disclosure.notes, [])
    }
  }
})

test('skip controls retain their one-time flag and show the stored notes', async (t) => {
  const f = fixture(t)
  f.preferences.add({ app: 'Fixture Editor', note: 'Use clear headings' })
  await f.call('/prefs skip')
  assert.equal(f.preferences.isSkipOnce(), true)
  assert.equal(f.dialogs.at(-1).detail, '1. Use clear headings')
  assert.equal(f.events.at(-1).payload.skipOnce, true)
  await f.call('/prefs list')
  assert.equal(f.preferences.isSkipOnce(), true)
  assert.equal(f.events.length, 1)
  await f.call('/prefs unskip')
  assert.equal(f.preferences.isSkipOnce(), false)
  assert.equal(f.events.at(-1).payload.skipOnce, false)
})

test('cancellation, active tasks and focus changes cannot write preferences', async (t) => {
  const f = fixture(t)
  f.preferences.add({ app: 'Fixture Editor', note: 'Unchanged' })
  const original = readFileSync(join(f.dir, 'app-preferences.json'))
  f.setApprove(() => 0)
  await f.call('/prefs add Cancelled')
  assert.equal(f.dialogs.length, 1)

  f.session.task = {}
  await assert.rejects(f.call('/prefs add Busy'))
  assert.equal(f.dialogs.length, 1)
  f.session.task = null
  f.setActive(null)
  await assert.rejects(f.call('/prefs add Not focused'))
  assert.equal(f.dialogs.length, 1)

  f.setActive({ id: 7, app: 'Fixture Editor' })
  f.setApprove(() => {
    f.setActive({ id: 8, app: 'Other Editor' })
    return 1
  })
  await assert.rejects(f.call('/prefs add Wrong focus'))
  assert.equal(f.dialogs.length, 2)
  assert.equal(f.events.length, 0)
  assert.deepEqual(readFileSync(join(f.dir, 'app-preferences.json')), original)
})

test('explicit recovery shows empty notes after preserving the corrupt file', async (t) => {
  const f = fixture(t)
  const dir = f.dir
  const original = Buffer.from([0xff, 0x41, 0x09, 0x0a])
  writeFileSync(join(dir, 'app-preferences.json'), original)
  await f.call('/prefs recover')
  assert.equal(f.dialogs.length, 2)
  assert.equal(f.dialogs[0].defaultId, 0)
  assert.equal(f.dialogs[1].detail, '/prefs add …')
  assert.equal(f.dialogs[1].message, 'Fixture Editor · 0/5 (Global 0/12)')
  const backup = readdirSync(dir).filter(name => name.endsWith('.bak'))
  assert.equal(backup.length, 1)
  assert.deepEqual(readFileSync(join(dir, backup[0])), original)
  assert.deepEqual(f.persisted(), [])
  assert.equal(f.events.length, 1)
})
