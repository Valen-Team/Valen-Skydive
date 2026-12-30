import { createRequire } from 'node:module'
import { posix } from 'node:path'

const MAX_META_BYTES = 256 * 1024
const MAX_FIELD_CHARS = 200
const UTF8 = 0x08000100
let readBinary

// Parse the bytes already read from disk. Only top-level string values are app metadata.
function createBinaryReader() {
  const cf = createRequire(import.meta.url)('koffi').load(
    '/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation',
  )
  const dataCreate = cf.func('void *CFDataCreate(void *, const uint8_t *, long)')
  const parse = cf.func('void *CFPropertyListCreateWithData(void *, void *, unsigned long, void *, void *)')
  const type = cf.func('unsigned long CFGetTypeID(void *)')
  const dictionaryType = cf.func('unsigned long CFDictionaryGetTypeID()')()
  const stringType = cf.func('unsigned long CFStringGetTypeID()')()
  const stringCreate = cf.func('void *CFStringCreateWithCString(void *, str, uint32_t)')
  const get = cf.func('void *CFDictionaryGetValue(void *, void *)')
  const length = cf.func('long CFStringGetLength(void *)')
  const copy = cf.func('bool CFStringGetCString(void *, void *, long, uint32_t)')
  const release = cf.func('void CFRelease(void *)')

  return (bytes) => {
    const data = dataCreate(null, bytes, bytes.length)
    if (!data) return {}
    let dict
    try {
      dict = parse(null, data, 0, null, null)
      if (!dict || type(dict) !== dictionaryType) return {}
      return fields((name) => {
        const key = stringCreate(null, name, UTF8)
        if (!key) return ''
        try {
          const value = get(dict, key)
          if (!value || type(value) !== stringType || length(value) > MAX_FIELD_CHARS) return ''
          const buffer = Buffer.alloc(MAX_FIELD_CHARS * 4 + 1)
          if (!copy(value, buffer, buffer.length, UTF8)) return ''
          const text = buffer.toString('utf8', 0, buffer.indexOf(0))
          return text.length === length(value) ? text.trim() : ''
        } finally {
          release(key)
        }
      })
    } finally {
      if (dict) release(dict)
      release(data)
    }
  }
}

function fields(get) {
  return {
    appId: get('CFBundleIdentifier'),
    displayName: get('CFBundleDisplayName'),
    bundleName: get('CFBundleName'),
    executable: get('CFBundleExecutable'),
  }
}

function decodeXmlEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
}

function readXmlPlistString(content, key) {
  const re = new RegExp(`<key>\\s*${key}\\s*<\\/key>\\s*<string>([^<]{1,${MAX_FIELD_CHARS}})<\\/string>`)
  const match = re.exec(content)
  return match ? decodeXmlEntities(match[1].trim()) : ''
}

export function readMacAppInfo(appPath, readFile) {
  try {
    const raw = readFile(posix.join(appPath, 'Contents', 'Info.plist'))
    if (!raw || raw.length > MAX_META_BYTES) return {}
    let meta
    if (Buffer.isBuffer(raw) && raw.toString('latin1', 0, 8) === 'bplist00') {
      if (process.platform !== 'darwin') return {}
      readBinary ??= createBinaryReader()
      meta = readBinary(raw)
    } else {
      const xml = raw.toString('utf8')
      if (!xml.includes('<plist')) return {}
      meta = fields((key) => readXmlPlistString(xml, key))
    }
    const name = meta.executable
    if (name && name !== '.' && name !== '..' && !/[\/\x00-\x1f]/.test(name)) {
      meta.executablePath = posix.join(appPath, 'Contents', 'MacOS', name)
    }
    return meta
  } catch {
    return {}
  }
}
