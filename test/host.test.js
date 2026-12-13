import test from 'node:test'
import assert from 'node:assert/strict'
import { createStorage } from '../host.js'

test('DSH domain snapshots use their own namespace, support recovery and preserve local edits', async () => {
  const db = new Map()
  const files = new Map()
  let close, closed = 0
  const host = {
    get(key) {
      assert.equal(key, 'storageDomain')
      return { async open(spec) {
        assert.equal(spec.name, 'auto_round')
        return {
          table(name) {
            assert.equal(name, 'snapshots')
            return { get: id => db.get(id), put: (id, value) => db.set(id, spec.tables.snapshots.valueSchema.parse(value)) }
          },
          async close() { closed++ }
        }
      } }
    },
    logger: { info() {} },
    effect(fn) { close = fn() }
  }
  const open = () => createStorage(host, path => files.get(path), (path, data) => files.set(path, data))
  const store = open()
  const first = { cursor: 1 }
  const one = store.write('A', first)
  first.cursor = 9
  await Promise.all([one, store.write('B', { cursor: 2 })])
  await close()
  files.delete('A')
  files.set('B', { cursor: 3 })
  const restored = open()
  assert.deepEqual(await restored.read('A'), { cursor: 1 })
  assert.deepEqual(await restored.read('B'), { cursor: 3 })
  await close()
  assert.equal(closed, 2)
})
