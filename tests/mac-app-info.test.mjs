import assert from 'node:assert/strict'
import test from 'node:test'
import { discoverLocalApps, matchAppPolicy } from '../desktop/app-policy.mjs'
import { evaluateAppPolicy, scanKnownApps } from '../desktop/known-apps.mjs'

// Binary plist with a Unicode display name, bundle ID, name and executable.
const binary = Buffer.from(
  'YnBsaXN0MDDUAQIDBAUGBwhfEBNDRkJ1bmRsZURpc3BsYXlOYW1lXxASQ0ZCdW5kbGVFeGVjdXRhYmxlXxASQ0ZCdW5kbGVJZGVudGlmaWVyXENGQnVuZGxlTmFtZWR5Ok+LXpR1KFdFeGFtcGxlXxASb3JnLmV4YW1wbGUuQmluYXJ5VkJpbmFyeQgRJzxRXmdvhAAAAAAAAAEBAAAAAAAAAAkAAAAAAAAAAAAAAAAAAACL',
  'base64',
)

function catalogs(data) {
  const options = {
    platform: 'darwin',
    home: '',
    readDir: (root) => (root === '/Applications' ? [{ name: 'Example.app', isDirectory: () => true }] : []),
    readFile: () => data,
  }
  const [app] = scanKnownApps(options).apps
  return { app, installed: discoverLocalApps(options) }
}

test(
  'binary bundle metadata agrees across launch and privacy settings',
  { skip: process.platform !== 'darwin' },
  () => {
    const { app, installed } = catalogs(binary)
    assert.equal(app.appId, 'org.example.Binary')
    assert.deepEqual(app.aliases, ['示例应用', 'Binary'])
    assert.equal(app.executablePath, '/Applications/Example.app/Contents/MacOS/Example')
    assert.equal(installed.length, 1)
    assert.equal(installed[0].selectable, true)
    assert.equal(installed[0].bundleId, app.appId)
    assert.equal(installed[0].executablePath, app.executablePath)
    assert.equal(evaluateAppPolicy(app, { rules: [], matchAppPolicy }).allowed, true)
    for (const key of ['bundleId', 'executablePath']) {
      const rules = [{ platform: 'darwin', mode: 'exclude', [key]: installed[0][key] }]
      assert.equal(evaluateAppPolicy(app, { rules, matchAppPolicy }).policy, 'exclude')
    }
  },
)

test('installed XML bundles stay selectable without runtime IDs and reject executable traversal', () => {
  const { app, installed } = catalogs(
    Buffer.from(
      '<plist><dict><key>CFBundleIdentifier</key><string>org.example.Xml</string>' +
        '<key>CFBundleExecutable</key><string>../Other</string></dict></plist>',
    ),
  )
  assert.equal(installed[0].selectable, true)
  assert.equal(installed[0].bundleId, 'org.example.Xml')
  assert.equal(installed[0].executablePath, null)
  assert.equal(app.executablePath, undefined)
})

test('truncated or oversized binary plists cannot authorize a launch', () => {
  for (const data of [binary.subarray(0, 20), Buffer.concat([binary, Buffer.alloc(256 * 1024)])]) {
    const { app, installed } = catalogs(data)
    assert.deepEqual(installed, [])
    assert.equal(evaluateAppPolicy(app, { rules: [], matchAppPolicy }).policy, 'unknown')
  }
})

test('an executable name alone does not authorize a known app without a valid bundle ID', () => {
  const { app } = catalogs('<plist><dict><key>CFBundleExecutable</key><string>Example</string></dict></plist>')
  assert.ok(app.executablePath)
  assert.equal(evaluateAppPolicy(app, { rules: [], matchAppPolicy }).policy, 'unknown')
})
