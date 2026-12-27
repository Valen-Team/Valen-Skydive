import { python } from './helpers/document-python.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import {
  createDocumentMcpHandler,
  createDocumentToolsService,
  DOCUMENT_MCP_TOOLS,
  importDocumentRuntime,
  inspectDocumentRuntime,
  installDocumentRuntime,
  loadDocumentRuntimeManifest,
  resolveSystemPython,
  setDocumentRuntimeEnabled,
  suggestCopyPath,
  uninstallDocumentRuntime,
} from '../desktop/document-tools.mjs'
import { parseDocumentRuntimeArgs } from '../tools/document-runtime/install.mjs'
import { mountDocumentTools } from '../ui/document-tools.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const FIXTURE_CSV = join(ROOT, 'tests', 'fixtures', 'office', 'sample-quotes.csv')
const MANIFEST_PATH = join(ROOT, 'tools', 'document-runtime', 'manifest.json')
const REQUIREMENTS_PATH = join(ROOT, 'tools', 'document-runtime', 'requirements.txt')

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function writeTestModules(modulesDir) {
  mkdirSync(modulesDir, { recursive: true })

  // sheet.py: pure stdlib CSV inspect / sort / error / slow / missing_dep / mutate_attempt
  writeFileSync(
    join(modulesDir, 'sheet.py'),
    `import csv
import time
from pathlib import Path
from shared import DocumentToolError, make_result, require_dependency

def run(operation, inputs, output, options):
    if operation == 'missing_dep':
        require_dependency('skydive_nonexistent_office_dep_999', 'openpyxl', 'sheet')
    if operation == 'fail':
        raise RuntimeError('模拟工具内部异常')
    if operation == 'slow':
        delay = float(options.get('seconds', 5))
        time.sleep(delay)
        return make_result('慢任务完成')
    if operation == 'mutate_input':
        inputs[0].write_text('hacked', encoding='utf-8')
        return make_result('不应该成功')

    src = inputs[0]
    if src.suffix.lower() in {'.xlsx', '.xlsm'}:
        if operation == 'inspect':
            return make_result(f'只读检查工作簿 {src.name}', preview={'file': src.name, 'bytes': src.stat().st_size})
    with src.open('r', encoding='utf-8', newline='') as f:
        rows = list(csv.reader(f))
    header, body = (rows[0], rows[1:]) if rows else ([], [])

    if operation == 'inspect':
        return make_result(
            f'共 {len(body)} 行数据，列: {", ".join(header)}',
            changes=[],
            warnings=[],
            preview={'header': header, 'rowCount': len(body), 'sample': body[:3]},
        )

    if operation == 'sort':
        col_name = options.get('column', '总价')
        if col_name not in header:
            raise DocumentToolError('INVALID_OPTIONS', f'找不到列: {col_name}')
        idx = header.index(col_name)
        reverse = options.get('order') == 'desc'
        def sort_key(r):
            try:
                return (0, float(r[idx]))
            except Exception:
                return (1, str(r[idx]))
        sorted_body = sorted(body, key=sort_key, reverse=reverse)
        with output.open('w', encoding='utf-8', newline='') as f:
            writer = csv.writer(f)
            writer.writerow(header)
            writer.writerows(sorted_body)
        return make_result(
            f'按 {col_name} {"降序" if reverse else "升序"} 排序 {len(sorted_body)} 行',
            changes=[{'type': 'sort', 'column': col_name, 'rows': len(sorted_body)}],
            warnings=[],
            preview={'header': header, 'firstRow': sorted_body[0] if sorted_body else []},
        )

    raise DocumentToolError('INVALID_OPERATION', f'不支持的表格操作: {operation}')
`,
  )

  // pdf.py: pure stdlib minimal %PDF-1.4 split / inspect
  writeFileSync(
    join(modulesDir, 'pdf.py'),
    `from shared import DocumentToolError, make_result

def run(operation, inputs, output, options):
    if operation == 'inspect':
        raw = inputs[0].read_bytes()
        if not raw.startswith(b'%PDF-'):
            raise DocumentToolError('FILE_CORRUPT', '不是有效的 PDF 文件')
        return make_result('PDF 检查通过', preview={'bytes': len(raw)})
    if operation == 'split':
        pages = str(options.get('pages', '1'))
        content = f'%PDF-1.4\\n% split pages {pages}\\n%%EOF\\n'.encode('utf-8')
        output.write_bytes(content)
        return make_result(f'拆分页段 {pages}', changes=[{'pages': pages}], preview={'pages': pages})
    raise DocumentToolError('INVALID_OPERATION', f'不支持的 PDF 操作: {operation}')
`,
  )
}

function createFakeOoxmlWithMacro(destPath) {
  const script = `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as zf:
    zf.writestr('[Content_Types].xml', '<Types></Types>')
    zf.writestr('xl/vbaProject.bin', b'macro-bytes')
    zf.writestr('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Target="https://example.invalid/a" TargetMode="External"/></Relationships>')
`
  execFileSync(python, ['-c', script, destPath])
}

function makeFakeDom() {
  class FakeElement {
    constructor(tag, doc) {
      this.tagName = tag.toUpperCase()
      this.ownerDocument = doc
      this.children = []
      this.attributes = {}
      this.dataset = {}
      this.style = {}
      this.listeners = {}
      this.disabled = false
      this.value = ''
      this.id = ''
      this.className = ''
      this._textContent = ''
      this.parentNode = null
    }
    get textContent() {
      return this._textContent
    }
    set textContent(v) {
      this._textContent = String(v ?? '')
      if (this._textContent === '') this.children = []
    }
    setAttribute(k, v) {
      this.attributes[k] = String(v)
    }
    getAttribute(k) {
      return this.attributes[k]
    }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue
        n.parentNode = this
        this.children.push(n)
      }
    }
    remove() {
      if (!this.parentNode) return
      const idx = this.parentNode.children.indexOf(this)
      if (idx !== -1) this.parentNode.children.splice(idx, 1)
      this.parentNode = null
    }
    addEventListener(type, fn) {
      ;(this.listeners[type] ||= []).push(fn)
    }
    removeEventListener(type, fn) {
      const list = this.listeners[type]
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx !== -1) list.splice(idx, 1)
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this)
      for (const child of this.children) child.findAll(pred, out)
      return out
    }
  }

  const doc = {
    documentElement: { lang: 'zh-CN' },
    head: null,
    body: null,
    createElement(tag) {
      return new FakeElement(tag, doc)
    },
    getElementById(id) {
      return doc.head.children.find((c) => c.id === id) || doc.body.findAll((c) => c.id === id)[0] || null
    },
  }
  doc.head = new FakeElement('head', doc)
  doc.body = new FakeElement('body', doc)
  return doc
}

test('manifest and requirements.txt pin identical package versions and licenses', () => {
  const manifest = loadDocumentRuntimeManifest(MANIFEST_PATH)
  assert.equal(manifest.schemaVersion, 1)
  assert.deepEqual(Object.keys(manifest.modules).sort(), ['pdf', 'sheet', 'slides', 'word'])

  const reqLines = readFileSync(REQUIREMENTS_PATH, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
  const pinnedInReq = Object.fromEntries(
    reqLines.map((line) => {
      const [name, version] = line.split('==')
      assert.ok(name && version, `Expected pinned == version in requirements.txt: ${line}`)
      return [name, version]
    }),
  )
  for (const [pkg, meta] of Object.entries(manifest.packages)) {
    assert.equal(pinnedInReq[pkg], meta.version, `Version mismatch for ${pkg}`)
    assert.ok(meta.license, `Missing license for ${pkg}`)
    assert.ok(meta.importName, `Missing importName for ${pkg}`)
  }
  assert.equal(Object.keys(pinnedInReq).length, Object.keys(manifest.packages).length)
})

test('CLI arg parser parses check, offline import, disable, enable and uninstall flags', () => {
  assert.deepEqual(parseDocumentRuntimeArgs([]).action, 'check')
  const imported = parseDocumentRuntimeArgs(['--archive', '/tmp/rt.tar.gz', '--sha256', 'a'.repeat(64), '--offline-only'])
  assert.equal(imported.action, 'install')
  assert.equal(imported.archive, '/tmp/rt.tar.gz')
  assert.equal(imported.offlineOnly, true)
  assert.equal(parseDocumentRuntimeArgs(['--disable']).action, 'disable')
  assert.equal(parseDocumentRuntimeArgs(['--enable']).action, 'enable')
  assert.equal(parseDocumentRuntimeArgs(['--uninstall']).action, 'uninstall')
})

test('without optional extension installed, inspect degrades cleanly and run refuses without touching files', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'skydive-office-uninstalled-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const runtimeHome = join(temp, 'runtime')

  const status = await inspectDocumentRuntime({ home: runtimeHome })
  assert.equal(status.installed, false)
  assert.equal(status.available, false)
  assert.equal(status.status, 'not-installed')

  const inputCopy = join(temp, 'quotes.csv')
  copyFileSync(FIXTURE_CSV, inputCopy)
  const beforeBytes = readFileSync(inputCopy)

  const service = createDocumentToolsService({ home: runtimeHome })
  t.after(() => service.dispose())
  const { added } = await service.registerFiles([inputCopy])
  await assert.rejects(
    () => service.runCommand({ module: 'sheet', operation: 'inspect', handles: [added[0].handle] }),
    (err) => err.code === 'RUNTIME_NOT_INSTALLED',
  )
  assert.deepEqual(readFileSync(inputCopy), beforeBytes)
})

test('offline runtime import verifies checksum, rejects tamper/symlinks, supports disable/enable and clean uninstall', async (t) => {
  const py = await resolveSystemPython()
  if (!py) return t.skip('Python 3.10+ not available in test environment')

  const temp = mkdtempSync(join(tmpdir(), 'skydive-office-runtime-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const runtimeHome = join(temp, 'managed-runtime')
  const modulesDir = join(temp, 'modules')
  writeTestModules(modulesDir)

  // Build a valid offline .zip archive containing manifest.json + wheelhouse/
  const payloadDir = join(temp, 'payload')
  mkdirSync(join(payloadDir, 'wheelhouse'), { recursive: true })
  writeFileSync(
    join(payloadDir, 'manifest.json'),
    JSON.stringify({ runtimeId: 'open-skydive-document-runtime', runtimeVersion: '0.1.0' }),
  )
  writeFileSync(join(payloadDir, 'requirements.txt'), '# offline test\n')
  writeFileSync(join(payloadDir, 'wheelhouse', 'placeholder.whl'), 'wheel-bytes')

  const archiveZip = join(temp, 'doc-runtime-offline.zip')
  execFileSync(
    py.command,
    [
      ...py.args,
      '-c',
      `import sys, zipfile
from pathlib import Path
root = Path(sys.argv[1])
with zipfile.ZipFile(sys.argv[2], 'w') as zf:
    for p in root.rglob('*'):
        if p.is_file():
            zf.write(p, p.relative_to(root).as_posix())
`,
      payloadDir,
      archiveZip,
    ],
  )
  const validSha = sha256Buffer(readFileSync(archiveZip))

  // Tampered checksum must be rejected before installing anything.
  await assert.rejects(
    () =>
      importDocumentRuntime({
        home: runtimeHome,
        archive: archiveZip,
        expectedSha256: '0'.repeat(64),
        modulesDir,
        skipPipInstall: true,
      }),
    (err) => err.code === 'CHECKSUM_MISMATCH',
  )
  assert.equal(existsSync(runtimeHome), false)

  // Symlink archive must be rejected.
  const symlinkArchive = join(temp, 'link.zip')
  symlinkSync(archiveZip, symlinkArchive)
  await assert.rejects(
    () =>
      importDocumentRuntime({
        home: runtimeHome,
        archive: symlinkArchive,
        expectedSha256: validSha,
        modulesDir,
        skipPipInstall: true,
      }),
    (err) => err.code === 'INVALID_ARCHIVE',
  )

  // Valid offline import creates isolated venv and state.
  const installed = await importDocumentRuntime({
    home: runtimeHome,
    archive: archiveZip,
    expectedSha256: validSha,
    modulesDir,
    skipPipInstall: true,
  })
  assert.equal(installed.installed, true)
  assert.equal(installed.source, 'offline-archive')
  assert.equal(installed.archiveSha256, validSha)
  assert.equal(installed.status.installed, true)
  assert.equal(installed.status.enabled, true)
  assert.equal(installed.status.available, true)
  assert.equal(installed.status.modules.sheet.available, true)

  // Disable preserves install but blocks execution.
  const disabledStatus = await setDocumentRuntimeEnabled(false, { home: runtimeHome, modulesDir })
  assert.equal(disabledStatus.installed, true)
  assert.equal(disabledStatus.enabled, false)
  assert.equal(disabledStatus.status, 'disabled')

  const inputCopy = join(temp, 'quotes.csv')
  copyFileSync(FIXTURE_CSV, inputCopy)
  const service = createDocumentToolsService({ home: runtimeHome, modulesDir })
  t.after(() => service.dispose())
  const { added } = await service.registerFiles([inputCopy])
  await assert.rejects(
    () => service.runCommand({ module: 'sheet', operation: 'inspect', handles: [added[0].handle] }),
    (err) => err.code === 'RUNTIME_DISABLED',
  )

  // Re-enable restores execution.
  const reenabled = await setDocumentRuntimeEnabled(true, { home: runtimeHome, modulesDir })
  assert.equal(reenabled.enabled, true)
  assert.equal(reenabled.available, true)
  const inspected = await service.runCommand({ module: 'sheet', operation: 'inspect', handles: [added[0].handle] })
  assert.equal(inspected.readOnly, true)
  assert.equal(inspected.result.preview.rowCount, 3)

  // Uninstall removes managed runtime cleanly and is idempotent.
  const removed = uninstallDocumentRuntime({ home: runtimeHome })
  assert.equal(removed.uninstalled, true)
  assert.equal(removed.existed, true)
  assert.equal(existsSync(runtimeHome), false)
  const removedAgain = uninstallDocumentRuntime({ home: runtimeHome })
  assert.equal(removedAgain.existed, false)
})

test('end-to-end temp input -> preview -> reopen verify -> Save As copy -> open result leaves original untouched', async (t) => {
  const py = await resolveSystemPython()
  if (!py) return t.skip('Python 3.10+ not available in test environment')

  const temp = mkdtempSync(join(tmpdir(), 'skydive-office-e2e-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const runtimeHome = join(temp, 'runtime')
  const modulesDir = join(temp, 'modules')
  writeTestModules(modulesDir)

  await installDocumentRuntime({ home: runtimeHome, modulesDir, skipPipInstall: true })

  const srcCsv = join(temp, 'quotes.csv')
  copyFileSync(FIXTURE_CSV, srcCsv)
  const originalContent = readFileSync(srcCsv, 'utf8')

  const opened = []
  const service = createDocumentToolsService({
    home: runtimeHome,
    modulesDir,
    allowedRoots: [temp],
    openPath: async (p) => {
      opened.push(p)
      return ''
    },
  })
  t.after(() => service.dispose())

  const { added } = await service.registerFiles([srcCsv])
  assert.equal(added.length, 1)
  const handle = added[0].handle

  await assert.rejects(service.handleRequest({ action: 'registerFiles', paths: [srcCsv] }), { code: 'INVALID_ACTION' })
  const early = service.runCommand({ module: 'sheet', operation: 'inspect', handles: [handle] })
  assert.equal(service.cancelActive().cancelled, true)
  await assert.rejects(early, { code: 'CANCELLED' })

  // 1. Read-only inspect
  const inspectRes = await service.runCommand({ module: 'sheet', operation: 'inspect', handles: [handle] })
  assert.equal(inspectRes.readOnly, true)
  assert.equal(inspectRes.canSave, false)
  assert.equal(inspectRes.result.preview.rowCount, 3)

  // 2. Write operation stages preview and reopens via inspect
  const sortRes = await service.runCommand({
    module: 'sheet',
    operation: 'sort',
    handles: [handle],
    options: { column: '总价', order: 'asc' },
    outputExt: '.csv',
  })
  assert.equal(sortRes.readOnly, false)
  assert.equal(sortRes.canSave, true)
  await assert.rejects(service.commitPreview({ runId: sortRes.runId }), { code: 'STALE_PREVIEW' })
  await assert.rejects(service.commitPreview({ revision: sortRes.revision }), { code: 'STALE_PREVIEW' })
  assert.equal(sortRes.outputs.length, 1)
  assert.equal(sortRes.outputs[0].verified, true)
  assert.equal(sortRes.outputs[0].reopened.checked, true)
  assert.equal(sortRes.outputs[0].reopened.preview.rowCount, 3)
  assert.equal(sortRes.result.preview.firstRow[0], 'Cedar')
  assert.equal(readFileSync(srcCsv, 'utf8'), originalContent)

  // 3. Approve and Save As copy
  const destCsv = suggestCopyPath(srcCsv, { suffix: 'sorted', ext: '.csv' })
  const saved = await service.commitPreview({
    runId: sortRes.runId,
    revision: sortRes.revision,
    destination: destCsv,
  })
  assert.equal(saved.saved, true)
  assert.equal(saved.primaryPath, realpathSync(destCsv))

  // Saved copy contains sorted data (Cedar first); original is untouched.
  const savedText = readFileSync(destCsv, 'utf8')
  const lines = savedText.trim().split(/\r?\n/)
  assert.match(lines[1], /^Cedar,42,8,51,387$/)
  assert.equal(readFileSync(srcCsv, 'utf8'), originalContent)

  // Temp run directory was cleaned up after commit.
  const remainingTemp = existsSync(join(runtimeHome, 'tmp')) ? readdirSync(join(runtimeHome, 'tmp')) : []
  assert.equal(remainingTemp.length, 0)

  // 4. Stale approval cannot re-commit after save.
  await assert.rejects(
    () => service.commitPreview({ runId: sortRes.runId, revision: sortRes.revision, destination: join(temp, 'again.csv') }),
    (err) => err.code === 'NO_PENDING_PREVIEW',
  )

  // 5. Open result works ONLY for saved path, rejects arbitrary path.
  const openRes = await service.openResult({ path: destCsv })
  assert.equal(openRes.opened, true)
  assert.deepEqual(opened, [realpathSync(destCsv)])
  await assert.rejects(() => service.openResult({ path: srcCsv }), (err) => err.code === 'OUT_OF_BOUNDS')

  // Removing an unrelated file keeps the staged copy; removing its source
  // invalidates approval and must not write another copy.
  const otherCsv = join(temp, 'other.csv')
  copyFileSync(FIXTURE_CSV, otherCsv)
  const { added: other } = await service.registerFiles([otherCsv])
  const pending = await service.runCommand({
    module: 'sheet', operation: 'sort', handles: [handle], options: { column: '总价', order: 'asc' }, outputExt: '.csv',
  })
  service.removeFile(other[0].handle)
  assert.equal(service.getPreview().runId, pending.runId)
  service.removeFile(handle)
  assert.equal(service.getPreview(), null)
  const removedDest = join(temp, 'removed-source-copy.csv')
  await assert.rejects(service.commitPreview({
    runId: pending.runId, revision: pending.revision, destination: removedDest,
  }), { code: 'NO_PENDING_PREVIEW' })
  assert.equal(existsSync(removedDest), false)
  assert.equal(readFileSync(srcCsv, 'utf8'), originalContent)
})

test('multi-output split dispatches multiple runner invocations and saves all parts without clobbering', async (t) => {
  const py = await resolveSystemPython()
  if (!py) return t.skip('Python 3.10+ not available in test environment')

  const temp = mkdtempSync(join(tmpdir(), 'skydive-office-split-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const runtimeHome = join(temp, 'runtime')
  const modulesDir = join(temp, 'modules')
  writeTestModules(modulesDir)
  await installDocumentRuntime({ home: runtimeHome, modulesDir, skipPipInstall: true })

  const srcPdf = join(temp, 'bundle.pdf')
  writeFileSync(srcPdf, '%PDF-1.4\n% source\n%%EOF\n')
  const original = readFileSync(srcPdf)

  const service = createDocumentToolsService({ home: runtimeHome, modulesDir })
  t.after(() => service.dispose())
  const { added } = await service.registerFiles([srcPdf])

  const request = {
    module: 'pdf',
    operation: 'split',
    handles: [added[0].handle],
    options: { splits: [{ name: '界'.repeat(79), pages: '1-2' }, { name: 'part-b', pages: '3-4' }] },
  }
  const preview = await service.runCommand(request)
  assert.equal(preview.outputs.length, 2)
  assert.equal(preview.outputs[0].formatCheck, 'pdf-header-ok')
  assert.equal(preview.outputs[1].reopened.checked, true)
  assert.deepEqual(preview.outputs.map((output) => extname(output.name)), ['.pdf', '.pdf'])

  const outDir = join(temp, 'split-out')
  mkdirSync(outDir)
  const saved = await service.commitPreview({
    runId: preview.runId,
    revision: preview.revision,
    destination: outDir,
  })
  assert.equal(saved.paths.length, 2)
  assert.deepEqual(saved.paths.map((path) => extname(path)), ['.pdf', '.pdf'])
  assert.match(readFileSync(saved.paths[0], 'utf8'), /split pages 1-2/)
  assert.match(readFileSync(saved.paths[1], 'utf8'), /split pages 3-4/)
  const copies = saved.paths.map((path) => readFileSync(path))
  const retry = await service.runCommand(request)
  await assert.rejects(service.commitPreview({
    runId: retry.runId, revision: retry.revision, destination: outDir,
  }), { code: 'OUTPUT_EXISTS' })
  assert.deepEqual(saved.paths.map((path) => readFileSync(path)), copies)
  assert.deepEqual(readFileSync(srcPdf), original)
})

test('safety invariants: cancel, source-changed, output-collision, out-of-bounds, tool-exception, timeout, missing-dep, macro-block and MCP handle-only never modify original', async (t) => {
  const py = await resolveSystemPython()
  if (!py) return t.skip('Python 3.10+ not available in test environment')

  const temp = mkdtempSync(join(tmpdir(), 'skydive-office-safety-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const runtimeHome = join(temp, 'runtime')
  const modulesDir = join(temp, 'modules')
  writeTestModules(modulesDir)
  await installDocumentRuntime({ home: runtimeHome, modulesDir, skipPipInstall: true })

  const srcCsv = join(temp, 'source.csv')
  copyFileSync(FIXTURE_CSV, srcCsv)
  const original = readFileSync(srcCsv)

  const service = createDocumentToolsService({
    home: runtimeHome,
    modulesDir,
    allowedRoots: [temp],
  })
  t.after(() => service.dispose())
  const { added } = await service.registerFiles([srcCsv])
  const handle = added[0].handle

  // 1. Out-of-bounds: parent traversal, symlink input, outside allowedRoots
  await assert.rejects(() => service.registerFiles([`${temp}/../outside.csv`]), (err) => err.code === 'OUT_OF_BOUNDS')
  const symlinkInput = join(temp, 'link.csv')
  symlinkSync(srcCsv, symlinkInput)
  await assert.rejects(() => service.registerFiles([symlinkInput]), (err) => err.code === 'OUT_OF_BOUNDS')
  const outsideFile = join(tmpdir(), `skydive-outside-${Date.now()}.csv`)
  writeFileSync(outsideFile, 'a,b\n1,2\n')
  t.after(() => rmSync(outsideFile, { force: true }))
  await assert.rejects(() => service.registerFiles([outsideFile]), (err) => err.code === 'OUT_OF_BOUNDS')

  // 2. Arbitrary code / invalid module / invalid operation rejected before spawn
  await assert.rejects(
    () => service.runCommand({ module: '../os', operation: 'inspect', handles: [handle] }),
    (err) => err.code === 'INVALID_MODULE',
  )
  await assert.rejects(
    () => service.runCommand({ module: 'sheet', operation: 'inspect; rm -rf /', handles: [handle] }),
    (err) => err.code === 'INVALID_OPERATION',
  )

  // 3. Tool exception
  await assert.rejects(
    () => service.runCommand({ module: 'sheet', operation: 'fail', handles: [handle] }),
    (err) => err.code === 'TOOL_ERROR' && err.message.includes('模拟工具内部异常'),
  )

  // 4. Missing dependency
  await assert.rejects(
    () => service.runCommand({ module: 'sheet', operation: 'missing_dep', handles: [handle] }),
    (err) => err.code === 'MISSING_DEPENDENCY' && err.details.package === 'openpyxl',
  )

  // 5. Timeout kills hung subprocess and cleans temp
  await assert.rejects(
    () =>
      service.runCommand({
        module: 'sheet',
        operation: 'slow',
        handles: [handle],
        options: { seconds: 10 },
        timeoutMs: 250,
      }),
    (err) => err.code === 'TIMEOUT',
  )

  // 6. Cancel mid-run kills subprocess and cleans temp
  const ac = new AbortController()
  const running = service.runCommand({
    module: 'sheet',
    operation: 'slow',
    handles: [handle],
    options: { seconds: 10 },
    signal: ac.signal,
  })
  setTimeout(() => ac.abort(), 150)
  await assert.rejects(() => running, (err) => err.code === 'CANCELLED')

  // 7. Output collision AND overwrite-source refusal
  const staged = await service.runCommand({
    module: 'sheet',
    operation: 'sort',
    handles: [handle],
    options: { column: '总价', order: 'asc' },
    outputExt: '.csv',
  })
  await assert.rejects(
    () => service.commitPreview({ runId: staged.runId, revision: staged.revision, destination: srcCsv }),
    (err) => err.code === 'CANNOT_OVERWRITE_SOURCE',
  )
  const existingDest = join(temp, 'existing.csv')
  writeFileSync(existingDest, 'keep-me\n')
  await assert.rejects(
    () => service.commitPreview({ runId: staged.runId, revision: staged.revision, destination: existingDest }),
    (err) => err.code === 'OUTPUT_EXISTS',
  )
  assert.equal(readFileSync(existingDest, 'utf8'), 'keep-me\n')

  // 8. Source file modified after preview -> refuses commit
  const modifiedCsv = join(temp, 'mutable.csv')
  copyFileSync(FIXTURE_CSV, modifiedCsv)
  const { added: addedMut } = await service.registerFiles([modifiedCsv])
  const mutPreview = await service.runCommand({
    module: 'sheet',
    operation: 'sort',
    handles: [addedMut[0].handle],
    options: { column: '总价', order: 'asc' },
    outputExt: '.csv',
  })
  writeFileSync(modifiedCsv, readFileSync(modifiedCsv, 'utf8') + '额外行,1,1,1,2\n')
  const mutDest = join(temp, 'mut-out.csv')
  await assert.rejects(
    () => service.commitPreview({ runId: mutPreview.runId, revision: mutPreview.revision, destination: mutDest }),
    (err) => err.code === 'SOURCE_CHANGED',
  )
  assert.equal(existsSync(mutDest), false)
  service.discardPreview()

  // 9. Macro-bearing OOXML file: read-only inspect warns; write is blocked with MACRO_BLOCKED
  const macroXls = join(temp, 'macro-book.xlsm')
  createFakeOoxmlWithMacro(macroXls)
  const { added: addedMacro } = await service.registerFiles([macroXls])
  const macroInspect = await service.runCommand({ module: 'sheet', operation: 'inspect', handles: [addedMacro[0].handle] })
  assert.equal(macroInspect.readOnly, true)
  assert.ok(macroInspect.result.warnings.some((w) => w.includes('宏')), 'Expected macro warning on inspect')
  assert.ok(macroInspect.result.warnings.some((w) => w.includes('外部链接')), 'Expected external link warning on inspect')
  await assert.rejects(
    () => service.runCommand({ module: 'sheet', operation: 'sort', handles: [addedMacro[0].handle] }),
    (err) => err.code === 'MACRO_BLOCKED',
  )

  // 9b. IPC handleRequest router round-trip (status / pickFiles / run / saveCopy / openResult / close)
  const ipcSaved = join(temp, 'ipc-sorted.csv')
  const ipcOpened = []
  const ipcService = createDocumentToolsService({
    home: runtimeHome,
    modulesDir,
    allowedRoots: [temp],
    pickFiles: async () => [srcCsv],
    pickSavePath: async () => ipcSaved,
    openPath: async (p) => {
      ipcOpened.push(p)
      return ''
    },
  })
  t.after(() => ipcService.dispose())
  const picked = await ipcService.handleRequest({ action: 'pickFiles' })
  assert.equal(picked.files.length, 1)
  const ipcRun = await ipcService.handleRequest({
    action: 'run',
    module: 'sheet',
    operation: 'sort',
    handles: [picked.files[0].handle],
    options: { column: '总价', order: 'asc' },
    outputExt: '.csv',
  })
  const ipcSave = await ipcService.handleRequest({
    action: 'saveCopy',
    runId: ipcRun.runId,
    revision: ipcRun.revision,
  })
  assert.equal(ipcSave.saved, true)
  await ipcService.handleRequest({ action: 'openResult', path: ipcSaved })
  assert.deepEqual(ipcOpened, [realpathSync(ipcSaved)])
  await ipcService.handleRequest({ action: 'close' })

  // 10. MCP optional adapter strictly rejects raw file paths and only works with handles
  assert.equal(DOCUMENT_MCP_TOOLS.length, 2)
  const mcpHandler = createDocumentMcpHandler(service)
  await assert.rejects(
    () => mcpHandler('skydive_document_run', { module: 'sheet', operation: 'inspect', handles: [srcCsv] }),
    (err) => err.code === 'UNKNOWN_HANDLE',
  )
  const mcpOk = await mcpHandler('skydive_document_run', { module: 'sheet', operation: 'inspect', handles: [handle] })
  assert.equal(JSON.parse(mcpOk.content[0].text).readOnly, true)

  // Original source file remained 100% untouched across every negative test!
  assert.deepEqual(readFileSync(srcCsv), original)
  const leftoverRuns = existsSync(join(runtimeHome, 'tmp')) ? readdirSync(join(runtimeHome, 'tmp')) : []
  assert.equal(leftoverRuns.length, 0)
})

test('ui/document-tools.mjs bundles for browser and wires pick -> run -> preview -> approve -> open -> dispose', async () => {
  // 1. Browser build compatibility check via esbuild
  const bundled = await build({
    entryPoints: [join(ROOT, 'ui', 'document-tools.mjs')],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    write: false,
  })
  assert.ok(bundled.outputFiles[0].text.includes('mountDocumentTools'))

  // 2. Interactive component mount / flow / dispose test
  const doc = makeFakeDom()
  const root = doc.createElement('div')
  doc.body.append(root)

  const calls = []
  const mounted = mountDocumentTools(root, {
    autoCheck: false,
    call: async (action, payload) => {
      calls.push({ action, payload })
      if (action === 'status') {
        return {
          runtime: { installed: true, enabled: true, status: 'ready', runtimeVersion: '0.1.0', pythonVersion: '3.11.18', dir: '/cache/doc' },
          files: [],
          preview: null,
          savedPaths: [],
        }
      }
      if (action === 'pickFiles') {
        return { files: [{ handle: 'doc_1', name: 'quotes.csv', kind: 'sheet', size: 120 }] }
      }
      if (action === 'run') {
        return {
          runId: 'docrun_1',
          revision: 1,
          module: 'sheet',
          operation: 'sort',
          readOnly: false,
          canSave: true,
          result: { summary: '已排序 3 行', changes: [{ type: 'sort' }], warnings: [], preview: { firstRow: ['Cedar'] } },
          outputs: [{ name: 'quotes-preview.csv', size: 120, verified: true, formatCheck: 'utf8-ok' }],
        }
      }
      if (action === 'saveCopy') {
        return { saved: true, paths: ['/tmp/quotes-sorted.csv'], primaryPath: '/tmp/quotes-sorted.csv' }
      }
      if (action === 'openResult') {
        return { opened: true, path: payload.path }
      }
      return {}
    },
  })

  await mounted.refresh()
  const buttons = root.findAll((node) => node.tagName === 'BUTTON')
  const byText = (label) => buttons.find((b) => b.textContent.includes(label))

  await byText('选择文件').onclick()
  await byText('执行并预览').onclick()
  assert.equal(byText('批准并另存副本').disabled, false)
  await byText('批准并另存副本').onclick()

  const updatedButtons = root.findAll((node) => node.tagName === 'BUTTON')
  const openBtn = updatedButtons.find((b) => b.textContent.includes('打开结果'))
  assert.ok(openBtn, 'Expected Open Result button after saveCopy')
  await openBtn.onclick()

  assert.deepEqual(
    calls.map((c) => c.action),
    ['status', 'pickFiles', 'run', 'saveCopy', 'openResult'],
  )

  mounted.dispose()
  assert.equal(root.children.length, 0)
})


function documentPreviewFixture(t, respond, { readOnly = false } = {}) {
  const doc = makeFakeDom()
  const root = doc.createElement('div')
  doc.body.append(root)
  const files = [
    { handle: 'doc_1', name: 'source.csv', kind: 'sheet', size: 42 },
    { handle: 'doc_2', name: 'other.csv', kind: 'sheet', size: 42 },
  ]
  const preview = {
    runId: 'docrun_fixture',
    revision: 1,
    module: 'sheet',
    operation: 'sort',
    readOnly,
    canSave: !readOnly,
    handles: ['doc_1'],
    result: { summary: 'Fixture', preview: { sample: ['placeholder only'] } },
    outputs: [],
  }
  const runtime = { installed: true, enabled: true, status: 'ready' }
  const mounted = mountDocumentTools(root, {
    autoCheck: false,
    t: (_zh, en) => en,
    call: respond,
  })
  t.after(() => mounted.dispose())
  mounted.update({ runtime, files, preview })
  const button = (label) => root.findAll((node) => node.tagName === 'BUTTON').find((b) => b.textContent.includes(label))
  const markerVisible = () => root.findAll((node) => node.tagName === 'PRE').some((node) => node.textContent.includes('placeholder only'))
  const assertCleared = () => {
    assert.equal(markerVisible(), false)
    assert.equal(button('Approve').disabled, true)
    assert.equal(button('Discard').disabled, true)
  }
  return { mounted, root, files, preview, runtime, button, markerVisible, assertCleared }
}

test('document preview disappears after its source is removed, but not after an unrelated file is removed', async (t) => {
  const f = documentPreviewFixture(t, async (action, { handle }) => {
    assert.equal(action, 'removeFile')
    return { removed: true, files: handle === 'doc_2' ? [f.files[0]] : [] }
  })
  const removeButtons = () => f.root.findAll((node) => node.tagName === 'BUTTON' && node.textContent === 'Remove')
  await removeButtons()[1].onclick()
  assert.equal(f.markerVisible(), true)
  assert.equal(f.button('Approve').disabled, false)
  await removeButtons()[0].onclick()
  f.assertCleared()
})

test('clearing files removes the read-only preview and its displayed content', async (t) => {
  const f = documentPreviewFixture(t, async (action) => {
    assert.equal(action, 'clearFiles')
    return { files: [] }
  }, { readOnly: true })
  assert.equal(f.markerVisible(), true)
  await f.button('Clear').onclick()
  f.assertCleared()
})

test('document status null is authoritative and removes stale preview content', async (t) => {
  const f = documentPreviewFixture(t, async (action) => {
    assert.equal(action, 'status')
    return { runtime: f.runtime, files: [], preview: null, savedPaths: [] }
  })
  await f.mounted.refresh()
  f.assertCleared()
})

test('a status response captured during removal cannot resurrect a discarded document preview', async (t) => {
  const remove = Promise.withResolvers()
  const status = Promise.withResolvers()
  const f = documentPreviewFixture(t, (action) => {
    if (action === 'removeFile') return remove.promise
    if (action === 'status') return status.promise
    assert.fail('Unexpected action: ' + action)
  })
  const removal = f.button('Remove').onclick()
  const refresh = f.mounted.refresh()
  remove.resolve({ removed: true, files: [f.files[1]] })
  await removal
  f.assertCleared()
  assert.equal(f.button('Run & Preview').disabled, true)
  status.resolve({ runtime: f.runtime, files: f.files, preview: f.preview, savedPaths: [] })
  await refresh
  f.assertCleared()
  assert.equal(f.button('Run & Preview').disabled, false)
})

test('late status replies cannot overwrite the latest document preview state', async (t) => {
  const oldStatus = Promise.withResolvers()
  const newStatus = Promise.withResolvers()
  let calls = 0
  const f = documentPreviewFixture(t, (action) => {
    assert.equal(action, 'status')
    return ++calls === 1 ? oldStatus.promise : newStatus.promise
  })
  const oldRefresh = f.mounted.refresh()
  const newRefresh = f.mounted.refresh()
  newStatus.resolve({ runtime: f.runtime, files: [], preview: null, savedPaths: [] })
  await newRefresh
  oldStatus.resolve({ runtime: f.runtime, files: f.files, preview: f.preview, savedPaths: [] })
  await oldRefresh
  f.assertCleared()
})

test('a late document run reply cannot display preview data after cancellation', async (t) => {
  const run = Promise.withResolvers()
  const f = documentPreviewFixture(t, (action) => {
    if (action === 'run') return run.promise
    if (action === 'cancel') return { cancelled: true }
    assert.fail('Unexpected action: ' + action)
  })
  f.button('Run & Preview').onclick()
  await f.button('Cancel').onclick()
  f.assertCleared()
  run.resolve(f.preview)
  await new Promise((resolve) => setImmediate(resolve))
  f.assertCleared()
})

test('a status response captured during Save As cannot restore the saved document preview or lose the new copy', async (t) => {
  const save = Promise.withResolvers()
  const status = Promise.withResolvers()
  const path = '/tmp/fixture-saved.csv'
  const f = documentPreviewFixture(t, (action) => {
    if (action === 'saveCopy') return save.promise
    if (action === 'status') return status.promise
    assert.fail('Unexpected action: ' + action)
  })
  const saving = f.button('Approve').onclick()
  const refresh = f.mounted.refresh()
  save.resolve({ saved: true, paths: [path], primaryPath: path })
  await saving
  f.assertCleared()
  status.resolve({ runtime: f.runtime, files: f.files, preview: f.preview, savedPaths: [] })
  await refresh
  f.assertCleared()
  assert.ok(f.root.findAll((node) => node.textContent === path).length)
})

test('a successful Save As reply is recorded even if cancellation already cleared the preview', async (t) => {
  const save = Promise.withResolvers()
  const path = '/tmp/fixture-saved.csv'
  const f = documentPreviewFixture(t, (action) => {
    if (action === 'saveCopy') return save.promise
    if (action === 'cancel') return { cancelled: true }
    assert.fail('Unexpected action: ' + action)
  })
  const saving = f.button('Approve').onclick()
  await f.button('Cancel').onclick()
  f.assertCleared()
  save.resolve({ saved: true, paths: [path], primaryPath: path })
  await saving
  f.assertCleared()
  assert.ok(f.root.findAll((node) => node.textContent === path).length)
})

test('document setup finds Homebrew Python from Finder and explains the offline prerequisite', async () => {
  for (const prefix of ['/opt/homebrew', '/usr/local']) {
    const command = prefix + '/bin/python3'
    const selected = await resolveSystemPython({
      platform: 'darwin', env: { PATH: '/usr/bin:/bin' },
      exec: async (file) => {
        if (file !== command) throw Error('missing')
        return { stdout: '3.11.18|' + file }
      },
    })
    assert.equal(selected.command, command)
  }
  await assert.rejects(installDocumentRuntime({
    offlineOnly: true, archive: 'offline.zip', exec: async () => { throw Error('missing') },
  }), (err) => err.code === 'PYTHON_MISSING' && /离线导入.*需 Python 3\.10\+/.test(err.message))
})

function syntheticRuntimeInstall(t, { previous = true, failure = null, controller } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'doc-runtime-probe-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, 'runtime')
  const pythonPath = join(home, 'venv/bin/python')
  const marker = join(home, 'old-marker')
  const oldMeta = '{"runtimeVersion":"0.1.0","source":"online"}'
  const oldState = '{"enabled":true}'
  if (previous) {
    mkdirSync(dirname(pythonPath), { recursive: true })
    writeFileSync(pythonPath, 'old python')
    writeFileSync(marker, 'old runtime bytes')
    writeFileSync(join(home, 'installed.json'), oldMeta)
    writeFileSync(join(home, 'state.json'), oldState)
  }

  const probeBackups = []
  const backupPaths = () => readdirSync(dir).filter(name => name.startsWith('doc-runtime-stage-'))
    .map(name => join(dir, name, 'backup')).filter(existsSync)
  const exec = async (file, args) => {
    if (args[0] === '-c') return { stdout: '3.12.0|python3' }
    if (args[0] === '-m' && args[1] === 'venv') {
      const staged = join(args.at(-1), 'bin/python')
      mkdirSync(dirname(staged), { recursive: true })
      writeFileSync(staged, 'new python')
      return { stdout: '' }
    }
    if (args[0] === '-m' && args[1] === 'pip') return { stdout: '' }
    if (args.includes('--probe')) {
      const candidate = readFileSync(file, 'utf8') === 'new python'
      if (candidate) {
        assert.equal(file, pythonPath, 'probe must test the final installed path')
        probeBackups.push(backupPaths().map(path => readFileSync(join(path, 'old-marker'), 'utf8')))
        if (failure === 'probe') throw Error('fixture import failure')
        if (failure?.startsWith('backup-')) {
          const [backup] = backupPaths()
          renameSync(backup, join(dirname(backup), 'old-relocated'))
          if (failure.includes('replaced')) {
            mkdirSync(backup)
            writeFileSync(join(backup, 'unrelated-marker'), 'independent backup-path content')
          }
          if (failure.endsWith('-failure')) throw Error('fixture probe failed')
        }
        if (failure === 'replaced') {
          renameSync(home, join(dir, 'concurrently-moved'))
          mkdirSync(home)
          writeFileSync(join(home, 'other-marker'), 'independent runtime')
          throw Error('fixture import failure')
        }
        if (failure === 'cancel') controller.abort()
      }
      return { stdout: JSON.stringify({
        ok: true,
        python: { version: '3.12.0' },
        packages: candidate && failure === 'incomplete' ? { openpyxl: { installed: false } } : {},
      }) }
    }
    throw Error('Unexpected fixture subprocess: ' + file)
  }
  const options = { home, env: { HOME: dir }, platform: 'linux', exec, signal: controller?.signal }
  const expectOld = () => {
    assert.equal(readFileSync(marker, 'utf8'), 'old runtime bytes')
    assert.equal(readFileSync(pythonPath, 'utf8'), 'old python')
    assert.equal(readFileSync(join(home, 'installed.json'), 'utf8'), oldMeta)
    assert.equal(readFileSync(join(home, 'state.json'), 'utf8'), oldState)
    assert.deepEqual(readdirSync(dir), ['runtime'])
  }
  return { dir, home, pythonPath, marker, options, probeBackups, backupPaths, expectOld }
}

test('runtime installation preserves the previous environment on a failed final probe', async (t) => {
  for (const failure of ['probe', 'incomplete', 'cancel']) {
    await t.test(failure, async (t) => {
      const controller = new AbortController()
      const f = syntheticRuntimeInstall(t, { failure, controller })
      assert.equal((await inspectDocumentRuntime(f.options)).status, 'ready')
      await assert.rejects(installDocumentRuntime(f.options), {
        code: failure === 'cancel' ? 'CANCELLED' : 'PROBE_FAILED',
      })
      assert.deepEqual(f.probeBackups, [['old runtime bytes']])
      f.expectOld()
      assert.equal((await inspectDocumentRuntime({ ...f.options, signal: undefined })).status, 'ready')
    })
  }
})

test('runtime installation removes an invalid first install instead of reporting success', async (t) => {
  const f = syntheticRuntimeInstall(t, { previous: false, failure: 'probe' })
  await assert.rejects(installDocumentRuntime(f.options), { code: 'PROBE_FAILED' })
  assert.equal(existsSync(f.home), false)
  assert.deepEqual(readdirSync(f.dir), [])
})

test('runtime installation discards the old backup only after a successful final probe', async (t) => {
  const f = syntheticRuntimeInstall(t)
  const result = await installDocumentRuntime(f.options)
  assert.deepEqual(f.probeBackups, [['old runtime bytes']])
  assert.equal(result.installed, true)
  assert.equal(result.status.status, 'ready')
  assert.equal(readFileSync(f.pythonPath, 'utf8'), 'new python')
  assert.equal(existsSync(f.marker), false)
  assert.deepEqual(readdirSync(f.dir), ['runtime'])
})

test('runtime installation preserves a recoverable backup when restoring it fails', async (t) => {
  const f = syntheticRuntimeInstall(t, { failure: 'probe' })
  await assert.rejects(installDocumentRuntime({
    ...f.options,
    swap(from, to) {
      if (basename(from) === 'backup') throw Error('fixture restore failure')
      renameSync(from, to)
    },
  }), { code: 'ROLLBACK_FAILED' })
  const [backup] = f.backupPaths()
  assert.ok(backup)
  assert.equal(readFileSync(join(backup, 'old-marker'), 'utf8'), 'old runtime bytes')
  assert.equal(readFileSync(join(backup, 'venv/bin/python'), 'utf8'), 'old python')
})

test('runtime installation refuses to overwrite a different directory after the probe starts', async (t) => {
  const f = syntheticRuntimeInstall(t, { failure: 'replaced' })
  await assert.rejects(installDocumentRuntime(f.options), { code: 'ROLLBACK_FAILED' })
  assert.equal(readFileSync(join(f.home, 'other-marker'), 'utf8'), 'independent runtime')
  assert.equal(readFileSync(join(f.backupPaths()[0], 'old-marker'), 'utf8'), 'old runtime bytes')
})

test('runtime installation retains changed or missing backups for manual recovery', async (t) => {
  for (const change of ['replaced', 'missing']) {
    for (const probe of ['success', 'failure']) {
      await t.test(`${change} backup, ${probe === 'success' ? 'successful' : 'failing'} probe`, async (t) => {
        const f = syntheticRuntimeInstall(t, { failure: `backup-${change}-${probe}` })
        await assert.rejects(installDocumentRuntime(f.options), error =>
          error.code === 'ROLLBACK_FAILED' && /备份已更改或丢失/.test(error.message))
        const stage = readdirSync(f.dir).find(name => name.startsWith('doc-runtime-stage-'))
        assert.ok(stage, 'do not delete staging when the original backup moved')
        const staged = join(f.dir, stage)
        assert.equal(readFileSync(join(staged, 'old-relocated/old-marker'), 'utf8'), 'old runtime bytes')
        assert.equal(readFileSync(f.pythonPath, 'utf8'), 'new python')
        if (change === 'replaced') {
          assert.equal(readFileSync(join(staged, 'backup/unrelated-marker'), 'utf8'), 'independent backup-path content')
        } else assert.equal(existsSync(join(staged, 'backup')), false)
      })
    }
  }
})

test('runtime installation restores the previous directory if the initial swap fails', async (t) => {
  const f = syntheticRuntimeInstall(t)
  await assert.rejects(installDocumentRuntime({
    ...f.options,
    swap(from, to) {
      if (to === f.home && basename(from) !== 'backup') throw Error('fixture initial swap failure')
      renameSync(from, to)
    },
  }), /fixture initial swap failure/)
  f.expectOld()
})

test('runtime installation probe failure is reported to the document settings UI', async (t) => {
  const fixture = syntheticRuntimeInstall(t, { failure: 'probe' })
  const doc = makeFakeDom()
  const root = doc.createElement('div')
  doc.body.append(root)
  const errors = []
  const mounted = mountDocumentTools(root, {
    autoCheck: false,
    t: (_zh, en) => en,
    call: (action) => {
      assert.equal(action, 'install')
      return installDocumentRuntime(fixture.options)
    },
    onError: error => errors.push(error),
  })
  t.after(() => mounted.dispose())
  mounted.update({ runtime: await inspectDocumentRuntime(fixture.options) })
  const install = root.findAll(node => node.tagName === 'BUTTON').find(node => node.textContent === 'Install')
  assert.ok(install)
  await install.onclick()
  assert.equal(errors[0]?.code, 'PROBE_FAILED')
  assert.equal(root.findAll(node => node.textContent === 'Runtime installed').length, 0)
  assert.ok(root.findAll(node => node.textContent.includes('fixture import failure')).length)
  assert.ok(root.findAll(node => node.dataset?.state === 'ready').length)
  fixture.expectOld()
})
