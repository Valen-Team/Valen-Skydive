import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { createSessionStore } from '../desktop/session-store.mjs'
import { emptySessionMemory, MAX_SESSION_MEMORY_BYTES } from '../src/session-memory.mjs'

const stamp = 1700000000000
const state = (goal = 'Inspect menu') => ({
  version: 1,
  checkpoint: {scope:'desktop', goal, revisions:[], historyLabel:null, history:[{name:'mark'}],
    rounds:1, spentRounds:1, spentSteps:1, roundLimit:20, stepLimit:60, checkpoint:null, savedAt:stamp},

})
const ERROR = /^Error: SESSION_MEMORY_STORAGE_UNAVAILABLE$/
const posix = process.platform !== 'win32'

function fixture(t, options = {}) {
  const root = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'session-memory-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'private')
  const memory = join(directory, 'checkpoint.json')
  const marker = join(directory, 'checkpoint-recovery.enabled')
  const store = createSessionStore({ directory, now: () => stamp, ...options })
  return { root, directory, memory, marker, store }
}

function createPrivateFile(file, content) {
  fs.writeFileSync(file, content, { flag: 'wx', mode: 0o600 })
}

test('a missing private store is off, empty and side-effect-free', { skip: !posix }, t => {
  const { directory, store } = fixture(t)
  assert.equal(store.isEnabled(), false)
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.equal(store.clear(), true)
  assert.equal(store.setEnabled(false), false)
  assert.equal(fs.existsSync(directory), false)
  assert.throws(() => store.save({ version: 1, recentTasks: [], checkpoint: null, arbitrary: 'fixture' }), ERROR)
  assert.equal(fs.existsSync(directory), false)
})

test('load status distinguishes known absent/valid/expired from uncertain unreadable state', { skip: !posix }, t => {
  const { directory, memory, store } = fixture(t)
  assert.equal(store.loadStatus(), 'uncertain')
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.equal(store.loadStatus(), 'ok')
  fs.mkdirSync(directory, { mode: 0o700 })
  createPrivateFile(memory, '{broken fixture')
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.equal(store.loadStatus(), 'uncertain')
  fs.writeFileSync(memory, JSON.stringify(state()))
  assert.deepEqual(store.load(), state())
  assert.equal(store.loadStatus(), 'ok')
  fs.chmodSync(memory, 0o644)
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.equal(store.loadStatus(), 'uncertain')
  fs.chmodSync(memory, 0o600)
  assert.deepEqual(store.load(), state())
  assert.equal(store.loadStatus(), 'ok')
  const expired = createSessionStore({ directory, now: () => stamp + 31 * 86400000 })
  assert.deepEqual(expired.load(), emptySessionMemory())
  assert.equal(expired.loadStatus(), 'ok')
  assert.equal(fs.existsSync(memory), false)
})

test('private atomic store persists only canonical state and explicit opt-in marker', { skip: !posix }, t => {
  const { directory, memory, marker, store } = fixture(t)
  assert.equal(store.setEnabled(true), true)
  assert.equal(store.isEnabled(), true)
  assert.equal(fs.readFileSync(marker, 'utf8'), '1\n')
  assert.deepEqual(store.save(state()), state())
  assert.deepEqual(store.load(), state())
  assert.deepEqual(JSON.parse(fs.readFileSync(memory, 'utf8')), state())
  assert.equal(fs.statSync(directory).mode & 0o777, 0o700)
  assert.equal(fs.statSync(memory).mode & 0o777, 0o600)
  assert.equal(fs.statSync(marker).mode & 0o777, 0o600)
  const before = fs.statSync(memory, { bigint: true }).ino
  store.save(state('Inspect second menu'))
  assert.notEqual(fs.statSync(memory, { bigint: true }).ino, before)
  const reopened = createSessionStore({ directory, now: () => stamp })
  assert.deepEqual(reopened.load(), state('Inspect second menu'))
  assert.equal(reopened.isEnabled(), true)
  assert.equal(reopened.setEnabled(false), false)
  assert.equal(reopened.clear(), true)
  assert.equal(reopened.clear(), true)
  assert.equal(reopened.isEnabled(), false)
  assert.deepEqual(reopened.load(), emptySessionMemory())
  assert.deepEqual(fs.readdirSync(directory), [])
})

test('corrupt JSON and invalid markers stay untouched; expired state is removed', { skip: !posix }, t => {
  const { directory, memory, marker, store } = fixture(t)
  fs.mkdirSync(directory, { mode: 0o700 })
  createPrivateFile(memory, '{bad')
  createPrivateFile(marker, '0\n')
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.equal(store.isEnabled(), false)
  assert.equal(fs.readFileSync(memory, 'utf8'), '{bad')
  assert.equal(fs.readFileSync(marker, 'utf8'), '0\n')
  fs.writeFileSync(memory, Buffer.from([0xff, 0xfe]))
  assert.deepEqual(store.load(), emptySessionMemory())
  fs.writeFileSync(memory, JSON.stringify({ ...state(), privatePayload: 'hidden' }))
  assert.deepEqual(store.load(), emptySessionMemory())
  store.save(state())
  const later = createSessionStore({ directory, now: () => stamp + 31 * 86400000 })
  assert.deepEqual(later.load(), emptySessionMemory())
  assert.equal(fs.existsSync(memory), false) // expired records removed physically
})

test('exact 24-hour deadline erases the only checkpoint on next read', { skip: !posix }, t => {
  const { directory, memory, store } = fixture(t)
  store.save(state())
  assert.deepEqual(createSessionStore({directory, now: () => stamp + 86400000 - 1}).load(), state())
  assert.deepEqual(createSessionStore({directory, now: () => stamp + 86400000}).load(), emptySessionMemory())
  assert.equal(fs.existsSync(memory), false)
})

const stageName = '.checkpoint-01234567-abcd-4def-8f01-234567890abc.tmp'

test('restart discards interrupted atomic stages without reading or promoting uncommitted data', { skip: !posix }, t => {
  const { directory, memory, store } = fixture(t)
  store.save(state())
  const interrupted = join(directory, stageName)
  const unrelated = join(directory, '.checkpoint-unrelated.tmp')
  const wrongUuidVersion = join(directory, stageName.replace('-4def-', '-5def-'))
  createPrivateFile(interrupted, JSON.stringify(state('Never committed')))
  createPrivateFile(unrelated, 'unrelated fixture')
  createPrivateFile(wrongUuidVersion, 'not the staging namespace')
  const reopened = createSessionStore({directory, now: () => stamp})
  assert.deepEqual(reopened.load(), state())
  assert.equal(fs.existsSync(interrupted), false)
  // A partial write or an expired checkpoint left by a process crash is never
  // parsed and is erased on the next store access.
  createPrivateFile(interrupted, Buffer.from([0xff, 0xfe]))
  const expired = createSessionStore({directory, now: () => stamp + 86400000})
  assert.deepEqual(expired.load(), emptySessionMemory())
  assert.equal(expired.loadStatus(), 'ok')
  assert.equal(fs.existsSync(memory), false)
  assert.equal(fs.existsSync(interrupted), false)
  // Forget also cleans residue even when no canonical checkpoint exists.
  createPrivateFile(interrupted, 'private interrupted fixture')
  assert.equal(store.clear(), true)
  assert.equal(fs.existsSync(interrupted), false)
  createPrivateFile(interrupted, 'private interrupted fixture')
  store.save(state())
  assert.equal(fs.existsSync(interrupted), false)
  createPrivateFile(interrupted, 'private interrupted fixture')
  store.save(emptySessionMemory())
  assert.equal(fs.existsSync(interrupted), false)
  assert.equal(fs.existsSync(memory), false)
  assert.equal(fs.readFileSync(unrelated, 'utf8'), 'unrelated fixture')
  assert.equal(fs.readFileSync(wrongUuidVersion, 'utf8'), 'not the staging namespace')
})

test('unsafe reserved staging entries fail closed and never delete linked or nonprivate files', { skip: !posix }, t => {
  const { root, directory, memory, store } = fixture(t)
  store.save(state())
  const interrupted = join(directory, stageName)
  const outside = join(root, 'outside.txt')
  createPrivateFile(outside, 'untouched outside fixture')
  fs.symlinkSync(outside, interrupted)
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.equal(store.loadStatus(), 'uncertain')
  assert.throws(() => store.save(state()), ERROR)
  assert.throws(() => store.clear(), ERROR)
  assert.equal(fs.existsSync(memory), false) // attempt safe canonical clear regardless
  assert.ok(fs.lstatSync(interrupted).isSymbolicLink())
  fs.unlinkSync(interrupted)
  fs.linkSync(outside, interrupted)
  assert.throws(() => store.clear(), ERROR)
  assert.equal(fs.statSync(outside).nlink, 2)
  fs.unlinkSync(interrupted)
  createPrivateFile(interrupted, 'unsafe mode fixture')
  fs.chmodSync(interrupted, 0o644)
  assert.throws(() => store.clear(), ERROR)
  assert.equal(fs.statSync(interrupted).mode & 0o777, 0o644)
  assert.equal(fs.readFileSync(outside, 'utf8'), 'untouched outside fixture')
})

test('staging cleanup refuses a racing replacement without reading or unlinking it', { skip: !posix }, t => {
  let interrupted
  let stageProbes = 0
  const injected = { ...fs, lstatSync(path, ...args) {
    if (interrupted && basename(path) === stageName && ++stageProbes === 3) {
      fs.renameSync(interrupted, interrupted + '.prior')
      createPrivateFile(interrupted, 'replacement fixture')
    }
    return fs.lstatSync(path, ...args)
  } }
  const { directory, memory, store } = fixture(t, { fs: injected })
  store.save(state())
  interrupted = join(directory, stageName)
  createPrivateFile(interrupted, 'original interrupted fixture')
  assert.throws(() => store.clear(), ERROR)
  assert.equal(fs.readFileSync(interrupted, 'utf8'), 'replacement fixture')
  assert.equal(fs.readFileSync(interrupted + '.prior', 'utf8'), 'original interrupted fixture')
  assert.equal(fs.existsSync(memory), false)
})

test('reentrant store operations never remove an active atomic stage', { skip: !posix }, t => {
  let peer
  let directory
  let checked = false
  const injected = { ...fs, writeFileSync(fd, bytes) {
    fs.writeFileSync(fd, bytes)
    if (!peer) return
    const name = fs.readdirSync(directory).find(name => /^\.checkpoint-.*\.tmp$/.test(name))
    assert.ok(name)
    assert.deepEqual(peer.load(), emptySessionMemory())
    assert.equal(peer.loadStatus(), 'uncertain')
    assert.throws(() => peer.clear(), ERROR)
    assert.throws(() => peer.save(state()), ERROR)
    assert.throws(() => peer.setEnabled(false), ERROR)
    assert.equal(fs.existsSync(join(directory, name)), true)
    checked = true
  } }
  const f = fixture(t, { fs: injected })
  directory = f.directory
  peer = createSessionStore({directory, now: () => stamp})
  f.store.save(state())
  assert.equal(checked, true)
  assert.deepEqual(peer.load(), state())
  assert.deepEqual(fs.readdirSync(directory), ['checkpoint.json'])
})

test('failure to delete expired state withholds stale checkpoint and underlying error', { skip: !posix }, t => {
  const { directory, memory, store } = fixture(t)
  store.save(state())
  const warning = []
  const stale = createSessionStore({directory, now: () => stamp + 86400000 + 1,
    onWarning: value => warning.push(value),
    fs: { ...fs, unlinkSync() { throw Error('private fixture error path') } },
  })
  assert.deepEqual(stale.load(), emptySessionMemory())
  assert.equal(stale.loadStatus(), 'uncertain')
  assert.deepEqual(warning, ['SESSION_MEMORY_STORAGE_UNAVAILABLE'])
  assert.deepEqual(JSON.parse(fs.readFileSync(memory, 'utf8')), state())
})

test('pre-rename IO failure leaves prior memory intact and removes owned temporary file', { skip: !posix }, t => {
  let fail = false
  const injected = { ...fs, writeFileSync(fd, bytes) {
    if (!fail) return fs.writeFileSync(fd, bytes)
    fs.writeSync(fd, bytes.subarray(0, 4))
    throw Error('private fixture error')
  } }
  const { directory, memory, store } = fixture(t, { fs: injected })
  store.save(state())
  fail = true
  assert.throws(() => store.save(state('Other')), ERROR)
  assert.deepEqual(store.load(), state())
  assert.deepEqual(JSON.parse(fs.readFileSync(memory, 'utf8')), state())
  assert.deepEqual(fs.readdirSync(directory), ['checkpoint.json'])
})

test('oversize is denied before read; growth during read is still bounded', { skip: !posix }, t => {
  let readCalls = 0
  let requested = 0
  let grow = false
  let memory
  const injected = { ...fs, readSync(fd, buf, off, len, pos) {
    readCalls++
    requested += len
    if (grow) {
      grow = false
      fs.appendFileSync(memory, Buffer.alloc(MAX_SESSION_MEMORY_BYTES + 1, 32))
    }
    return fs.readSync(fd, buf, off, len, pos)
  } }
  const f = fixture(t, { fs: injected })
  memory = f.memory
  fs.mkdirSync(f.directory, { mode: 0o700 })
  createPrivateFile(memory, Buffer.alloc(MAX_SESSION_MEMORY_BYTES + 1))
  assert.deepEqual(f.store.load(), emptySessionMemory())
  assert.equal(readCalls, 0)
  fs.writeFileSync(memory, JSON.stringify(state()))
  grow = true
  assert.deepEqual(f.store.load(), emptySessionMemory())
  assert.equal(readCalls, 1)
  assert.equal(requested, MAX_SESSION_MEMORY_BYTES + 1)
})

test('POSIX unsafe owner/mode is refused without chmod, reads or destructive repair', { skip: !posix }, t => {
  const { directory, memory, marker, store } = fixture(t)
  fs.mkdirSync(directory, { mode: 0o700 })
  createPrivateFile(memory, JSON.stringify(state()))
  createPrivateFile(marker, '1\n')
  fs.chmodSync(directory, 0o755)
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.equal(store.isEnabled(), false)
  assert.throws(() => store.save(state('Other')), ERROR)
  assert.throws(() => store.clear(), ERROR)
  assert.throws(() => store.setEnabled(false), ERROR)
  assert.equal(fs.statSync(directory).mode & 0o777, 0o755)
  fs.chmodSync(directory, 0o700)
  fs.chmodSync(memory, 0o644)
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.throws(() => store.save(state('Other')), ERROR)
  assert.throws(() => store.clear(), ERROR)
  assert.equal(fs.statSync(memory).mode & 0o777, 0o644)
  assert.deepEqual(JSON.parse(fs.readFileSync(memory, 'utf8')), state())
  fs.chmodSync(memory, 0o600)
  const otherUid = createSessionStore({ directory, now: () => stamp, getuid: () => process.getuid() + 1 })
  assert.deepEqual(otherUid.load(), emptySessionMemory())
  assert.throws(() => otherUid.clear(), ERROR)
})

test('symlink directory/ancestor, symlink file, hardlink and nonregular entries fail closed', { skip: !posix }, t => {
  const { root, directory, memory, marker, store } = fixture(t)
  const other = join(root, 'other')
  fs.mkdirSync(other, { mode: 0o700 })
  const target = join(other, 'checkpoint.json')
  createPrivateFile(target, JSON.stringify(state()))
  fs.symlinkSync(other, directory)
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.throws(() => store.save(state('Other')), ERROR)
  assert.throws(() => store.clear(), ERROR)
  const child = join(directory, 'child')
  fs.mkdirSync(join(other, 'child'), { mode: 0o700 })
  const seen = []
  const nested = createSessionStore({ directory: child, now: () => stamp, fs: { ...fs, lstatSync(path, ...args) {
    seen.push(path)
    return fs.lstatSync(path, ...args)
  } } })
  assert.throws(() => nested.save(state('Other')), ERROR)
  assert.deepEqual(nested.load(), emptySessionMemory())
  assert.ok(seen.includes(directory))
  assert.ok(!seen.some(path => path === child || path.startsWith(child + '/')))
  fs.unlinkSync(directory)
  fs.mkdirSync(directory, { mode: 0o700 })
  fs.symlinkSync(target, memory)
  fs.symlinkSync(target, marker)
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.equal(store.isEnabled(), false)
  assert.throws(() => store.save(state('Other')), ERROR)
  assert.throws(() => store.clear(), ERROR)
  assert.throws(() => store.setEnabled(false), ERROR)
  assert.throws(() => store.setEnabled(true), ERROR)
  assert.ok(fs.lstatSync(memory).isSymbolicLink())
  fs.unlinkSync(memory)
  fs.linkSync(target, memory)
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.throws(() => store.clear(), ERROR)
  assert.throws(() => store.save(state('Other')), ERROR)
  fs.unlinkSync(memory)
  fs.mkdirSync(memory, { mode: 0o700 })
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.throws(() => store.save(state('Other')), ERROR)
  assert.throws(() => store.clear(), ERROR)
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), state())
})

test('file swap between lstat and open is never read (including a symlink swap)', { skip: !posix }, t => {
  let memory
  let target
  let read = false
  let swap = ''
  const injected = { ...fs, openSync(path, flags, mode) {
    if (swap && basename(path) === 'checkpoint.json') {
      const next = swap
      swap = ''
      fs.renameSync(memory, memory + '.prior')
      if (next === 'symlink') fs.symlinkSync(target, memory)
      else createPrivateFile(memory, JSON.stringify(state('Racing file')))
    }
    return fs.openSync(path, flags, mode)
  }, readSync(...args) {
    read = true
    return fs.readSync(...args)
  } }
  const f = fixture(t, { fs: injected })
  memory = f.memory
  target = join(f.root, 'outside.json')
  createPrivateFile(target, JSON.stringify(state('Outside file')))
  f.store.save(state())
  swap = 'regular'
  assert.deepEqual(f.store.load(), emptySessionMemory())
  assert.equal(read, false)
  fs.unlinkSync(memory)
  fs.renameSync(memory + '.prior', memory)
  swap = 'symlink'
  assert.deepEqual(f.store.load(), emptySessionMemory())
  assert.equal(read, false)
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), state('Outside file'))
})

test('an atomically competing replacement is not overwritten and temp is removed', { skip: !posix }, t => {
  let memory
  let race = false
  const injected = { ...fs, writeFileSync(fd, bytes) {
    fs.writeFileSync(fd, bytes)
    if (race) {
      race = false
      fs.renameSync(memory, memory + '.prior')
      createPrivateFile(memory, JSON.stringify(state('Competing writer')))
    }
  } }
  const f = fixture(t, { fs: injected })
  memory = f.memory
  f.store.save(state())
  race = true
  assert.throws(() => f.store.save(state('New')), ERROR)
  assert.deepEqual(f.store.load(), state('Competing writer'))
  assert.ok(!fs.readdirSync(f.directory).some(name => name.endsWith('.tmp')))
})

test('Linux directory descriptor prevents a path swap redirecting a write', { skip: process.platform !== 'linux' }, t => {
  let directory
  let other
  let race = false
  const injected = { ...fs, openSync(path, flags, mode) {
    if (race && basename(path).endsWith('.tmp')) {
      race = false
      fs.renameSync(directory, directory + '.moved')
      fs.symlinkSync(other, directory)
    }
    return fs.openSync(path, flags, mode)
  } }
  const f = fixture(t, { fs: injected })
  directory = f.directory
  other = join(f.root, 'other')
  fs.mkdirSync(other, { mode: 0o700 })
  const protectedPath = join(other, 'checkpoint.json')
  createPrivateFile(protectedPath, JSON.stringify(state('Outside')))
  f.store.save(state())
  race = true
  assert.throws(() => f.store.save(state('New')), ERROR)
  assert.deepEqual(JSON.parse(fs.readFileSync(protectedPath, 'utf8')), state('Outside'))
  assert.deepEqual(JSON.parse(fs.readFileSync(join(directory + '.moved', 'checkpoint.json'), 'utf8')), state())
  assert.deepEqual(fs.readdirSync(other), ['checkpoint.json'])
  assert.deepEqual(fs.readdirSync(directory + '.moved'), ['checkpoint.json'])
})

test('Windows ACL fixtures enforce current-user DACL before bytes, existing access and rename', t => {
  const root = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'session-memory-win-fixture-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'private')
  const memory = join(directory, 'checkpoint.json')
  const sid = 'S-1-5-21-111111111-222222222-333333333-1001'
  const privateAcl = 'D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;' + sid + ')'
  const broadAcl = privateAcl + '(A;;FR;;;WD)'
  let broad = ''
  let failRestrict = false
  let unprotected = false
  let reads = 0
  let writes = 0
  const restricted = []
  const windowsAcl = {
    getCurrentUserSid: () => sid,
    readSddl(path) {
      if (unprotected) return privateAcl.replace('D:P', 'D:')
      return path === broad ? broadAcl : privateAcl
    },
    restrict(path, isDir, currentSid) {
      assert.equal(currentSid, sid)
      restricted.push([path, isDir])
      if (!isDir) {
        assert.equal(fs.statSync(path).size, 0) // no bytes before ACL
        if (failRestrict) throw Error('private fixture path should not appear')
      }
    },
  }
  const injected = { ...fs,
    readSync(...args) { reads++; return fs.readSync(...args) },
    writeFileSync(...args) { writes++; return fs.writeFileSync(...args) },
  }
  const options = { directory, platform: 'win32', env: { USERPROFILE: root }, windowsAcl, now: () => stamp, fs: injected }
  const store = createSessionStore(options)
  assert.equal(store.isEnabled(), false)
  store.setEnabled(true)
  store.save(state())
  assert.deepEqual(store.load(), state())
  assert.equal(store.isEnabled(), true)
  assert.equal(restricted.filter(([, isDir]) => isDir).length, 1)
  assert.equal(restricted.filter(([, isDir]) => !isDir).length, 2)
  const oldReads = reads
  const oldWrites = writes
  for (const target of [directory, memory]) {
    broad = target
    assert.deepEqual(store.load(), emptySessionMemory())
    assert.throws(() => store.save(state('Other')), ERROR)
    assert.throws(() => store.clear(), ERROR)
    assert.equal(reads, oldReads)
    assert.equal(writes, oldWrites)
  }
  broad = ''
  unprotected = true
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.throws(() => store.save(state('Other')), ERROR)
  assert.equal(reads, oldReads)
  assert.equal(writes, oldWrites)
  unprotected = false
  failRestrict = true
  assert.throws(() => store.save(state('Other')), ERROR)
  assert.equal(writes, oldWrites)
  assert.ok(!fs.readdirSync(directory).some(name => name.endsWith('.tmp')))
  assert.deepEqual(store.load(), state())
  const noAcl = createSessionStore({ ...options, windowsAcl: null })
  assert.deepEqual(noAcl.load(), emptySessionMemory())
  assert.equal(noAcl.isEnabled(), false)
  assert.throws(() => noAcl.clear(), ERROR)
  assert.throws(() => noAcl.save(state('Other')), ERROR)
  assert.deepEqual(JSON.parse(fs.readFileSync(memory, 'utf8')), state())
  assert.equal(store.clear(), true)
  assert.equal(store.setEnabled(false), false)
})
