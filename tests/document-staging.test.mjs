import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createDocumentToolsService } from '../desktop/document-tools.mjs'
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
