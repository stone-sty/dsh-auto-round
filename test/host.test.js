import test from 'node:test'
import assert from 'node:assert/strict'
import { activate, applyPermission, checkSessionPreferences, createStorage } from '../host.js'

test('a permission choice writes one sandbox and one approval event', () => {
  const appended = []
  applyPermission({ session: { append: (type, data) => appended.push({ type, data }) } }, 'read-only')
  assert.deepEqual(appended, [
    { type: 'sandbox/mode', data: { mode: 'read-only' } },
    { type: 'approval/policy', data: { policy: 'ask' } },
  ])
  appended.length = 0
  applyPermission({ session: { append: (type, data) => appended.push({ type, data }) } }, 'danger-full-access')
  assert.deepEqual(appended[1], { type: 'approval/policy', data: { policy: 'never' } })
  assert.throws(() => applyPermission({ session: { append() {} } }, 'root'), /权限无效/)
  // A Session without a log is left untouched instead of failing the round.
  applyPermission({ session: { id: 'plain' } }, 'read-only')
})

test('model and team choices apply only to fresh sessions without changing DSH defaults', async () => {
  const modelSelection = {provider:'local',model:'A',reasoningEffort:'off'}
  const calls = []
  const services = {
    sessionController:{
      create:async()=>{},
      resolveAgent:async id=>({agent:{session:{id},model:{select:value=>calls.push([id,value])}}})
    },
    llm:{isModelInCatalog:async(p,m)=>p==='local' && m==='A',resolveCallConfig:async()=>{}},
    agentTeams:{setEnabled:async(agent,value)=>calls.push([agent.session.id,value])}
  }
  const ctx={get:key=>services[key]}
  for(const [id,teamEnabled] of [['first',true],['next',false],['existing',true]]) {
    await activate(ctx,id,{modelSelection,teamEnabled},id!=='existing')
  }
  assert.deepEqual(calls,[['first',modelSelection],['first',true],['next',modelSelection],['next',false]])
  await assert.rejects(checkSessionPreferences(ctx,{modelSelection:{...modelSelection,model:'missing'}}),/不可用/)
})

test('activation pins the permission only on a freshly created Session', async () => {
  const appended = []
  const created = []
  const controller = {
    async create(request) { created.push(request) },
    async resolveAgent(id) {
      return { agent: { session: { id, append: (type, data) => appended.push({ type, data }) } } }
    }
  }
  const ctx = {
    get(key) { return key === 'sessionController' ? controller : undefined },
    logger: { info() {}, warn() {} }
  }
  const options = { sessionCwd: '', sessionPreset: '', sessionPermission: 'read-only' }
  const agent = await activate(ctx, 'fresh', options, true, true)
  assert.equal(agent.session.id, 'fresh')
  assert.deepEqual(created, [{ sessionId: 'fresh' }])
  assert.deepEqual(appended, [
    { type: 'sandbox/mode', data: { mode: 'read-only' } },
    { type: 'approval/policy', data: { policy: 'ask' } },
  ])
  // Reusing an existing Session must keep its recorded permission.
  appended.length = 0
  await activate(ctx, 'existing', options, false, false)
  assert.deepEqual(created, [{ sessionId: 'fresh' }])
  assert.deepEqual(appended, [])
})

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
