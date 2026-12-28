// Optional single recovery checkpoint. No transcript, image, arbitrary input or
// error/path details belong here; the core owns validation and projection.
import { randomUUID } from 'node:crypto'
import * as nodeFs from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { defaultWindowsAcl, verifyWindowsSddl } from './bridge.mjs'
import {
  emptySessionMemory,
  MAX_SESSION_MEMORY_BYTES,
  normalizeSessionMemory,
} from '../src/session-memory.mjs'

const CHECKPOINT_FILE = 'checkpoint.json'
const ENABLED_FILE = 'checkpoint-recovery.enabled'
// Only files in this store's reserved v4 UUID staging namespace are ours.
// Never inspect or delete unrelated files, even in the dedicated directory.
const STAGING_NAME = /^\.checkpoint-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/
const activeWrites = new Set()

// The same private-file rules serve other small stores, each in its own directory.
const CHECKPOINT_FORMAT = {
  dataFile: CHECKPOINT_FILE,
  enabledFile: ENABLED_FILE,
  maxBytes: MAX_SESSION_MEMORY_BYTES,
  empty: emptySessionMemory,
  normalize: normalizeSessionMemory,
  isEmpty: state => !state.checkpoint,
}
const ERROR = 'SESSION_MEMORY_STORAGE_UNAVAILABLE'
const deny = () => { throw Error(ERROR) }
const sameFile = (a, b) => !!a && !!b && a.ino !== 0n && a.dev === b.dev && a.ino === b.ino
const sameVersion = (a, b) => sameFile(a, b) &&
  a.size === b.size && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs

// The trusted caller supplies a dedicated child of the Electron userData
// directory. Reject symlink ancestors and shared writable POSIX ancestors
// (except the usual root/owner sticky directories, e.g. /tmp).
// Same-UID processes and privileged system administrators are not isolated by
// filesystem permissions. The desktop already has a single-instance lock.
export function createSessionStore({
  directory,
  platform = process.platform,
  getuid = process.getuid,
  windowsAcl = platform === 'win32' ? defaultWindowsAcl() : null,
  env = process.env,
  now = Date.now,
  onWarning,
  fs = nodeFs, // deterministic race/ACL failure fixtures
  format = CHECKPOINT_FORMAT,
} = {}) {
  if (typeof directory !== 'string' || !isAbsolute(directory) || directory.includes('\0')) deny()
  directory = resolve(directory)
  if (dirname(directory) === directory) deny()
  const win = platform === 'win32'
  const directoryKey = win ? directory.toLowerCase() : directory
  const C = nodeFs.constants
  const stats = { bigint: true }
  const probe = path => fs.lstatSync(path, { ...stats, throwIfNoEntry: false })
  const readFdStat = fd => fs.fstatSync(fd, stats)
  const nofollow = win ? 0 : C.O_NOFOLLOW
  if (!win && (!nofollow || !C.O_DIRECTORY || typeof getuid !== 'function')) deny()

  function uid() {
    const n = getuid()
    if (!Number.isSafeInteger(n) || n < 0) deny()
    return BigInt(n)
  }

  function requireWindowsRoot() {
    // Windows path containment must be in a configured current-user profile,
    // never a UNC share, device path or alternate data stream.
    if (process.platform === 'win32' &&
        (!/^[A-Za-z]:\\/.test(directory) || /[:]/.test(directory.slice(2)))) deny()
    const dir = directory.toLowerCase()
    const roots = [env.LOCALAPPDATA, env.APPDATA, env.USERPROFILE]
    if (!roots.some(root => {
      if (typeof root !== 'string' || !isAbsolute(root)) return false
      const rel = relative(resolve(root).toLowerCase(), dir)
      return rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
    })) deny()
  }

  function ancestors() {
    const paths = []
    for (let path = dirname(directory); ; path = dirname(path)) {
      paths.unshift(path)
      if (dirname(path) === path) break
    }
    const list = []
    // Probe from root down: never probe a descendant of a rejected symlink.
    for (const path of paths) {
      const st = probe(path)
      if (!st) return null
      if (st.isSymbolicLink() || !st.isDirectory()) deny()
      if (!win) {
        // The sticky bit prevents other unprivileged users renaming our entry.
        if (st.uid !== uid() && st.uid !== 0n) deny()
        if ((st.mode & 0o022n) !== 0n && (st.mode & 0o1000n) === 0n) deny()
      }
      list.push([path, st])
    }
    return list
  }

  function acl(path, sid) {
    if (!windowsAcl || typeof windowsAcl.readSddl !== 'function') deny()
    const sddl = windowsAcl.readSddl(path)
    // Prevent a later parent ACL change from injecting an inherited grant.
    const descriptor = typeof sddl === 'string' ? sddl.trim().split(/\r?\n/).at(-1)?.trim() : ''
    if (!/^D:(?:P|AR|AI)*P(?:P|AR|AI)*\(/.test(descriptor) || !verifyWindowsSddl(sddl, sid).ok) deny()
  }

  function dirPrivate(st) {
    if (!st || st.isSymbolicLink() || !st.isDirectory()) deny()
    if (!win && (st.uid !== uid() || (st.mode & 0o7777n) !== 0o700n)) deny()
    return st
  }

  function filePrivate(st) {
    if (!st || st.isSymbolicLink() || !st.isFile() || st.nlink !== 1n) deny()
    if (!win && (st.uid !== uid() || (st.mode & 0o7777n) !== 0o600n)) deny()
    return st
  }

  function checkAncestors(list) {
    for (const [path, previous] of list) {
      const current = probe(path)
      if (!sameFile(current, previous) || current.mode !== previous.mode ||
          current.uid !== previous.uid || !current.isDirectory() || current.isSymbolicLink()) deny()
    }
  }

  function withDirectory(create, operation, missing) {
    if (win) requireWindowsRoot()
    // Missing ancestors/leaf on read: no creation, chmod, repair or other side effect.
    const parents = ancestors()
    if (!parents) {
      if (create) deny()
      return missing
    }
    checkAncestors(parents)
    let st = probe(directory)
    let created = false
    if (!st) {
      if (!create) return missing
      fs.mkdirSync(directory, { mode: 0o700 }) // one leaf, no recursive traversal
      created = true
      st = probe(directory)
    }
    dirPrivate(st)
    checkAncestors(parents)
    let sid = null
    let dirFd
    try {
      if (win) {
        sid = windowsAcl?.getCurrentUserSid?.()
        if (typeof sid !== 'string' || !/^S-1-\d+(?:-\d+)+$/.test(sid)) deny()
        // Restrict only our freshly created empty directory, never user files.
        if (created) windowsAcl.restrict(directory, true, sid)
        acl(directory, sid)
      } else {
        dirFd = fs.openSync(directory, C.O_RDONLY | C.O_DIRECTORY | nofollow)
        if (!sameFile(dirPrivate(readFdStat(dirFd)), st)) deny()
      }
      // On Linux, pin all file operations to an open directory descriptor.
      // On macOS/Windows, enforce private ancestors and recheck identities
      // around every operation; Node has no portable openat/renameat.
      const base = !win && process.platform === 'linux'
        ? '/proc/self/fd/' + dirFd : directory
      const check = () => {
        checkAncestors(parents)
        if (!sameFile(dirPrivate(probe(directory)), st)) deny()
        if (dirFd !== undefined && !sameFile(dirPrivate(readFdStat(dirFd)), st)) deny()
      }
      check()
      return operation({ base, sid, check, dirFd })
    } catch (error) {
      // If creating/restricting the dedicated empty leaf fails, do not strand
      // an insecure directory. rmdir cannot remove populated user data.
      if (created) {
        try {
          checkAncestors(parents)
          if (sameFile(probe(directory), st)) fs.rmdirSync(directory)
        } catch {}
      }
      throw error
    } finally {
      if (dirFd !== undefined) fs.closeSync(dirFd)
    }
  }

  function checkedFile(path, ctx) {
    ctx.check()
    const st = probe(path)
    if (!st) return null
    filePrivate(st)
    if (win) acl(path, ctx.sid)
    if (!sameVersion(filePrivate(probe(path)), st)) deny()
    ctx.check()
    return st
  }

  function readBounded(name, maxBytes, snapshot = false) {
    return withDirectory(false, ctx => {
      const path = join(ctx.base, name)
      const before = checkedFile(path, ctx)
      if (!before) return null
      if (before.size > BigInt(maxBytes)) deny()
      const fd = fs.openSync(path, C.O_RDONLY | nofollow | (win ? 0 : (C.O_NONBLOCK || 0)))
      try {
        const opened = filePrivate(readFdStat(fd))
        if (!sameVersion(opened, before) || opened.size > BigInt(maxBytes)) deny()
        if (!sameVersion(checkedFile(path, ctx), opened)) deny()
        const buffer = Buffer.alloc(maxBytes + 1)
        let offset = 0
        while (offset < buffer.length) {
          const count = fs.readSync(fd, buffer, offset, buffer.length - offset, null)
          if (!count) break
          offset += count
        }
        if (offset > maxBytes || BigInt(offset) !== opened.size ||
            !sameVersion(filePrivate(readFdStat(fd)), opened) ||
            !sameVersion(checkedFile(path, ctx), opened)) deny()
        const raw = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset))
        return snapshot ? { raw, stat: opened } : raw
      } finally {
        fs.closeSync(fd)
      }
    }, null)
  }

  function syncDirectory(fd) {
    if (fd === undefined) return
    // Directory sync strengthens crash durability where the FS supports it.
    try { fs.fsyncSync(fd) } catch (error) {
      if (!['EINVAL', 'ENOTSUP', 'EBADF'].includes(error?.code)) throw error
    }
  }

  function atomicWrite(name, raw, maxBytes, expected) {
    const data = Buffer.from(raw, 'utf8')
    if (data.length > maxBytes || activeWrites.has(directoryKey)) deny()
    activeWrites.add(directoryKey)
    try {
      return withDirectory(true, ctx => {
        const path = join(ctx.base, name)
        const before = checkedFile(path, ctx)
        if (expected && !sameVersion(before, expected)) deny()
        const tempName = '.checkpoint-' + randomUUID() + '.tmp'
        const temp = join(ctx.base, tempName)
        let fd
        let own
        let installed = false
        try {
          ctx.check()
          // On Windows the temp remains empty until its DACL has been verified.
          fd = fs.openSync(temp, C.O_WRONLY | C.O_CREAT | C.O_EXCL | nofollow, 0o600)
          own = readFdStat(fd)
          if (!own.isFile() || own.nlink !== 1n || !sameFile(probe(temp), own)) deny()
          if (win) {
            windowsAcl.restrict(temp, false, ctx.sid)
            acl(temp, ctx.sid)
          } else {
            if (own.uid !== uid()) deny()
            fs.fchmodSync(fd, 0o600) // only the fresh exclusive inode
          }
          if (!sameFile(filePrivate(readFdStat(fd)), own) ||
              !sameFile(checkedFile(temp, ctx), own)) deny()
          fs.writeFileSync(fd, data)
          fs.fsyncSync(fd)
          own = filePrivate(readFdStat(fd))
          if (own.size !== BigInt(data.length) || !sameVersion(checkedFile(temp, ctx), own)) deny()
          fs.closeSync(fd)
          fd = undefined
          const current = checkedFile(path, ctx)
          if (before ? !sameVersion(current, before) : !!current) deny()
          ctx.check()
          if (win) acl(ctx.base, ctx.sid)
          fs.renameSync(temp, path)
          installed = true
          const final = checkedFile(path, ctx)
          // Rename can legitimately update ctime; identity, size and mtime persist.
          if (!sameFile(final, own) || final.size !== own.size || final.mtimeNs !== own.mtimeNs) deny()
          syncDirectory(ctx.dirFd)
        } catch {
          // Remove only the inode created by this call, not a racing replacement
          // or a linked user file. Do not include raw bytes/paths/causes in errors.
          if (fd !== undefined) {
            try { fs.closeSync(fd) } catch {}
          }
          try {
            const cleanup = installed ? path : temp
            if (own && sameFile(probe(cleanup), own)) fs.unlinkSync(cleanup)
          } catch {}
          deny()
        }
        return true
      }, false)
    } finally {
      activeWrites.delete(directoryKey)
    }
  }

  function removeVerified(name, ctx, expected) {
    const path = join(ctx.base, name)
    const st = checkedFile(path, ctx)
    if (expected && !sameVersion(st, expected)) deny()
    if (st) {
      ctx.check()
      if (!sameVersion(probe(path), st)) deny()
      fs.unlinkSync(path)
      syncDirectory(ctx.dirFd)
    }
    return true
  }

  function remove(name, expected) {
    if (activeWrites.has(directoryKey)) deny()
    return withDirectory(false, ctx => removeVerified(name, ctx, expected), true)
  }

  function discardInterruptedStaging() {
    // Main creates this dedicated store only in the primary Electron instance.
    // Store calls are synchronous; across a crash/restart no other supported
    // writer remains. Refuse a same-process re-entrant active writer as well.
    // Do not parse staged bytes: they were never committed.
    if (activeWrites.has(directoryKey)) deny()
    return withDirectory(false, ctx => {
      ctx.check()
      for (const name of fs.readdirSync(ctx.base)) {
        if (!STAGING_NAME.test(name)) continue
        removeVerified(name, ctx)
      }
      ctx.check()
      return true
    }, true)
  }

  const { dataFile, enabledFile, maxBytes, empty, normalize, isEmpty } = format

  function clearCheckpoint() {
    if (activeWrites.has(directoryKey)) deny()
    // Still attempt removal of the canonical checkpoint if cleaning up staging
    // fails. Never claim clear succeeded when a possible residue remains.
    let failed = false
    try { discardInterruptedStaging() } catch { failed = true }
    try { remove(dataFile) } catch { failed = true }
    if (failed) deny()
    return true
  }

  // A safe empty fallback must not be confused with a known empty journal by
  // a caller deciding whether it may resume or start another task.
  let lastLoadStatus = 'uncertain'
  return {
    loadStatus() { return lastLoadStatus },
    load() {
      lastLoadStatus = 'uncertain'
      try {
        discardInterruptedStaging()
        const snapshot = readBounded(dataFile, maxBytes, true)
        if (!snapshot) {
          lastLoadStatus = 'ok'
          return empty()
        }
        const parsed = JSON.parse(snapshot.raw)
        const checked = normalize(parsed, { now: now() })
        // Never restore an expired checkpoint. Physically discard empty or
        // expired state on read, only if the verified file is still the same.
        // Corrupt or untrusted data remains unavailable and is never restored.
        if (isEmpty(checked)) remove(dataFile, snapshot.stat)
        lastLoadStatus = 'ok'
        return checked
      } catch {
        try { onWarning?.(ERROR) } catch {}
        return empty()
      }
    },
    save(state) {
      try {
        const checked = normalize(state, { now: now() })
        if (isEmpty(checked)) clearCheckpoint()
        else {
          discardInterruptedStaging()
          atomicWrite(dataFile, JSON.stringify(checked) + '\n', maxBytes)
        }
        return checked
      } catch {
        deny()
      }
    },
    clear() {
      try { return clearCheckpoint() } catch { deny() }
    },
    isEnabled() {
      try { return readBounded(enabledFile, 2) === '1\n' } catch { return false }
    },
    setEnabled(value) {
      try {
        if (value === true) atomicWrite(enabledFile, '1\n', 2)
        else if (value === false) remove(enabledFile)
        else deny()
        return value
      } catch {
        deny()
      }
    },
  }
}
