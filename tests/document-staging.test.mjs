import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createDocumentToolsService, suggestCopyPath } from '../desktop/document-tools.mjs'
import { python } from './helpers/document-python.mjs'

for (const name of ['short.csv', `${'a'.repeat(120)}.csv`, `${'é'.repeat(121)}.csv`, `${'界'.repeat(83)}.csv`]) {
  test(`document service stages, verifies and saves CSV with a ${Buffer.byteLength(name)}-byte filename`, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'skydive-stage-name-'))
    const service = createDocumentToolsService({ home: join(dir, 'runtime'), allowedRoots: [dir], pythonPath: python })
    t.after(() => {
      service.dispose()
      rmSync(dir, { recursive: true, force: true })
    })
    const source = join(dir, name)
    const original = 'Amount,Code\n2,B\n1,A\n'
    writeFileSync(source, original)
    const { added: [file] } = await service.registerFiles([source])
    assert.equal(file.ext, '.csv')
    assert.equal(file.name, name)
    const inspected = await service.runCommand({
      module: 'sheet', operation: 'inspect', handles: [file.handle],
    })
    assert.deepEqual(inspected.result.preview.rows, [['2', 'B'], ['1', 'A']])
    const sorted = await service.runCommand({
      module: 'sheet', operation: 'sort', handles: [file.handle],
      options: { column: 'Amount', order: 'asc' },
    })
    assert.equal(sorted.outputs[0].reopened.checked, true)
    assert.deepEqual(sorted.outputs[0].reopened.preview.rows, [['1', 'A'], ['2', 'B']])

    // A destination that already exists must still be refused, even for a long name.
    const occupied = sorted.outputs[0].suggestedPath
    writeFileSync(occupied, 'existing')
    await assert.rejects(service.commitPreview({
      runId: sorted.runId, revision: sorted.revision, destination: occupied,
    }), { code: 'OUTPUT_EXISTS' })
    assert.equal(readFileSync(occupied, 'utf8'), 'existing')
    const retry = await service.runCommand({
      module: 'sheet', operation: 'sort', handles: [file.handle],
      options: { column: 'Amount', order: 'asc' },
    })
    assert.notEqual(retry.outputs[0].suggestedPath, occupied)
    const saved = await service.commitPreview({
      runId: retry.runId, revision: retry.revision, destination: retry.outputs[0].suggestedPath,
    })
    assert.equal(saved.saved, true)
    assert.equal(readFileSync(source, 'utf8'), original)
    assert.equal(readFileSync(saved.primaryPath, 'utf8').replaceAll('\r\n', '\n'), 'Amount,Code\n1,A\n2,B\n')
  })
}

test('long filenames do not turn unsupported suffixes into supported formats', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-stage-ext-'))
  const service = createDocumentToolsService({ home: join(dir, 'runtime'), allowedRoots: [dir], pythonPath: python })
  t.after(() => {
    service.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  const source = join(dir, `${'a'.repeat(120)}.txt`)
  writeFileSync(source, 'Amount,Code\n2,B\n1,A\n')
  const { added: [file] } = await service.registerFiles([source])
  assert.equal(file.ext, '.txt')
  await assert.rejects(service.runCommand({
    module: 'sheet', operation: 'inspect', handles: [file.handle],
  }), { code: 'UNSUPPORTED_FEATURE', message: /\.txt/ })
})

for (const name of [`${'a'.repeat(116)}.csv${'b'.repeat(130)}`, ...(process.platform === 'win32' ? [] : ['trailing.csv '])]) {
  test('staging cannot change an unrecognized extension into CSV', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'skydive-stage-unsupported-'))
    const service = createDocumentToolsService({ home: join(dir, 'runtime'), allowedRoots: [dir], pythonPath: python })
    t.after(() => {
      service.dispose()
      rmSync(dir, { recursive: true, force: true })
    })
    const source = join(dir, name)
    writeFileSync(source, 'Amount,Code\n2,B\n1,A\n')
    const { added: [file] } = await service.registerFiles([source])
    assert.notEqual(file.ext, '.csv')
    await assert.rejects(service.runCommand({
      module: 'sheet', operation: 'inspect', handles: [file.handle],
    }), { code: 'UNSUPPORTED_FEATURE' })
  })
}

test('two inputs with the same truncated stem retain separate staged contents', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-stage-collision-'))
  const service = createDocumentToolsService({ home: join(dir, 'runtime'), allowedRoots: [dir], pythonPath: python })
  t.after(() => {
    service.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  const prefix = 'a'.repeat(120)
  const first = join(dir, `${prefix}-first.csv`)
  const second = join(dir, `${prefix}-second.csv`)
  writeFileSync(first, 'Amount,Code\n1,A\n')
  writeFileSync(second, 'Amount,Code\n2,B\n')
  const { added: [a, b] } = await service.registerFiles([first, second])
  for (const [handles, rows] of [[[a.handle, b.handle], [['1', 'A']]], [[b.handle, a.handle], [['2', 'B']]]]) {
    const result = await service.runCommand({ module: 'sheet', operation: 'inspect', handles })
    assert.deepEqual(result.result.preview.rows, rows)
  }
})

test('suggestCopyPath respects Windows MAX_PATH budget in deep directories', () => {
  const deepDir = join(tmpdir(), 'a'.repeat(80), 'b'.repeat(80))
  const source = join(deepDir, `${'c'.repeat(80)}.csv`)
  const first = suggestCopyPath(source, { suffix: 'sort', exists: () => false, platform: 'win32' })
  assert.ok(first.length <= 255, `expected <= 255 chars, got ${first.length}: ${first}`)
  assert.ok(first.endsWith('-sort.csv'))

  const second = suggestCopyPath(source, { suffix: 'sort', exists: (candidate) => candidate === first, platform: 'win32' })
  assert.notEqual(second, first)
  assert.ok(second.length <= 255, `expected <= 255 chars, got ${second.length}: ${second}`)
  assert.ok(second.endsWith('-sort-2.csv'))
})

test('document service keeps staged paths within Windows MAX_PATH under a deep runtime home', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-stage-deep-'))
  const deepHome = join(dir, 'runtime-' + 'r'.repeat(55), 'nested-' + 'n'.repeat(55))
  const service = createDocumentToolsService({ home: deepHome, allowedRoots: [dir], pythonPath: python })
  t.after(() => {
    service.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  const source = join(dir, `${'a'.repeat(120)}.csv`)
  writeFileSync(source, 'Amount,Code\n2,B\n1,A\n')
  const { added: [file] } = await service.registerFiles([source])
  const sorted = await service.runCommand({
    module: 'sheet', operation: 'sort', handles: [file.handle],
    options: { column: 'Amount', order: 'asc' },
  })
  assert.equal(sorted.outputs[0].reopened.checked, true)
  assert.deepEqual(sorted.outputs[0].reopened.preview.rows, [['1', 'A'], ['2', 'B']])
  if (process.platform === 'win32') {
    assert.ok(sorted.outputs[0].suggestedPath.length <= 255)
  }
})

test('Windows copy paths reserve the full extension and collision suffix before probing a file', () => {
  const base = join(tmpdir(), 'stage')
  const source = length => join(base, 'a'.repeat(length - base.length - 1), 'x.xlsx')
  const options = { suffix: 'filter', platform: 'win32', exists: () => false }
  assert.equal(suggestCopyPath(source(241), options).length, 255)
  assert.throws(() => suggestCopyPath(source(248), options), { code: 'PATH_TOO_LONG' })
  let probes = 0
  assert.throws(() => suggestCopyPath(source(241), { ...options, exists: () => ++probes }), { code: 'PATH_TOO_LONG' })
  assert.equal(probes, 1)
})

test('an over-budget Windows suggestion still allows saving a preview elsewhere', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'skydive-copy-')))
  const service = createDocumentToolsService({ home: join(dir, 'runtime'), platform: 'win32', pythonPath: python })
  t.after(() => {
    service.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  const deep = join(dir, 'a'.repeat(248 - dir.length))
  mkdirSync(deep)
  const source = join(deep, 'x.csv')
  writeFileSync(source, 'Amount,Code\n2,B\n1,A\n')
  const { added: [file] } = await service.registerFiles([source])
  const { runId, revision, outputs } = await service.runCommand({
    module: 'sheet', operation: 'sort', handles: [file.handle], options: { column: 'Amount' },
  })
  assert.equal(outputs[0].suggestedPath, null)
  const destination = join(dir, 'sorted.csv')
  await service.commitPreview({ runId, revision, destination })
  assert.equal(readFileSync(destination, 'utf8').replaceAll('\r\n', '\n'), 'Amount,Code\n1,A\n2,B\n')
})
