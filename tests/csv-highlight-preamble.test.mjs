import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createDocumentToolsService } from '../desktop/document-tools.mjs'
import { python } from './helpers/document-python.mjs'

function readCsv(path) {
  return JSON.parse(execFileSync(python, ['-c',
    "import csv,json,sys; print(json.dumps(list(csv.reader(open(sys.argv[1],encoding='utf-8',newline='')))))",
    path], { encoding: 'utf8' }))
}

test('CSV highlight preserves rows before the selected header in the saved copy', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'skydive-highlight-preamble-'))
  const service = createDocumentToolsService({ home: join(dir, 'runtime'), allowedRoots: [dir], pythonPath: python })
  t.after(() => {
    service.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  const source = join(dir, 'ledger.csv')
  const original = 'Ledger,"Q1, branch"\nRegion,São Paulo\nStatus,Label\nlate,beta\nok,gamma\n'
  writeFileSync(source, original)
  const { added: [file] } = await service.registerFiles([source])
  const result = await service.runCommand({
    module: 'sheet', operation: 'highlight', handles: [file.handle],
    options: { headerRow: 3, column: 'Status', op: 'eq', value: 'late', flagColumn: 'Flag' },
  })
  assert.equal(result.canSave, true)
  assert.equal(result.outputs[0].reopened.checked, true)
  assert.equal(result.result.preview.matchedRows, 1)
  const destination = join(dir, 'highlighted.csv')
  const saved = await service.commitPreview({ runId: result.runId, revision: result.revision, destination })
  assert.equal(saved.saved, true)
  assert.equal(readFileSync(source, 'utf8'), original)
  assert.deepEqual(readCsv(destination), [
    ['Ledger', 'Q1, branch'], ['Region', 'São Paulo'],
    ['Status', 'Label', 'Flag'], ['late', 'beta', 'eq'], ['ok', 'gamma', ''],
  ])
})
