import {
  MAX_IMPORT_BYTES,
  MAX_WORKFLOWS,
  WORKFLOW_EXPORT_FORMAT,
  WORKFLOW_SCHEMA_VERSION,
  importWorkflowJson,
} from './workflows.mjs'

const encoder = new TextEncoder()
const size = value => encoder.encode(value).length

// Only split the app's own export envelope. The normal importer checks each
// completed part before it reaches the clipboard, including the last one.
export function exportParts(raw) {
  const payload = JSON.parse(raw)
  if (payload?.format !== WORKFLOW_EXPORT_FORMAT || payload.version !== WORKFLOW_SCHEMA_VERSION ||
      !Array.isArray(payload.workflows) || !payload.workflows.length || payload.workflows.length > MAX_WORKFLOWS) {
    throw Error('WORKFLOW_EXPORT_FORMAT')
  }
  const { format, version, exportedAt, workflows } = payload
  if (size(raw) <= MAX_IMPORT_BYTES) {
    importWorkflowJson(raw)
    return [raw]
  }

  const ids = new Set()
  const parts = []
  const encode = items => JSON.stringify({ format, version, exportedAt, workflows: items }) + '\n'
  const overhead = size(encode([]))
  let used = overhead
  let items = []
  for (const workflow of workflows) {
    if (!workflow?.id || ids.has(workflow.id)) throw Error('WORKFLOW_EXPORT_ID')
    ids.add(workflow.id)
    const bytes = size(JSON.stringify(workflow))
    if (bytes + overhead > MAX_IMPORT_BYTES) throw Error('WORKFLOW_EXPORT_SIZE')
    if (used + bytes + (items.length ? 1 : 0) > MAX_IMPORT_BYTES) {
      parts.push(encode(items))
      items = []
      used = overhead
    }
    used += bytes + (items.length ? 1 : 0)
    items.push(workflow)
  }
  parts.push(encode(items))
  for (const part of parts) importWorkflowJson(part)
  return parts
}
