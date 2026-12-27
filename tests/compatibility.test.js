import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import semver from 'semver'

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

test('DSH admits the current RC through 0.4.0 stable, not earlier or later series', () => {
  const admits = version => semver.satisfies(version, manifest.engines.dsh, { includePrerelease: true })
  for (const version of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.0']) assert.ok(admits(version), version)
  for (const version of ['0.3.0-rc.5', '0.4.0-alpha.3', '0.4.0-rc.0', '0.4.1-alpha.1', '0.4.1', '0.5.0-alpha.1', '1.0.0']) {
    assert.ok(!admits(version), version)
  }
})
