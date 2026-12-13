import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

async function setup(t, config = {}, sessions, existingDir) {
  const dir = existingDir ?? await mkdtemp(join(tmpdir(), 'auto-round-'))
  const queuePath = join(dir, 'tasks.json')
  if (!existingDir) await writeFile(queuePath, JSON.stringify(['first', 'second']))
  if (sessions) await writeFile(queuePath + '.state.json', JSON.stringify({ sessions }))
  const handlers = {}, routes = {}, runs = []
  const lifecycles = []
  let lifecycle, connect
  const locations = new Map()
  const services = {
    workspaceRegistry: { list: () => config.workspaces ?? [], resolveByPath: config.lookup },
    connection: { fetch: { register(route) { routes[route.path.split('/').pop()] = route.fetch; return () => {} } } },
    sessionController: {
      async create({ sessionId, cwd }) { await config.onCreate?.(sessionId, queuePath); locations.set(sessionId, cwd) },
      async resolveAgent(id) {
        const idle = Promise.withResolvers()
        return { agent: {
          id, status: config.agentStatus?.(id, runs.length) ?? 'idle', session: { id }, whenIdle: () => idle.promise,
          followup(msg) {
            runs.push({ id, msg, cwd: locations.get(id), idle: idle.resolve })
            handlers['session/event']({ id }, { type: 'user/message', data: msg })
          }
        } }
      }
    }
  }
  apply({
    waterfall: config.waterfall,
    sessions: { flush: config.flush ?? (async () => true) },
    logger: { info() {}, warn() {} },
    inject(keys, bind) { if (keys[0] === 'sessionPersistence') { if (config.storage) bind({sessionPersistence: config.storage}); return } assert.deepEqual(keys, ['connection']); connect = () => bind(services) },
    on(key, fn) { const previous = handlers[key]; handlers[key] = (...args) => { previous?.(...args); return fn(...args) } },
    effect(fn) { const it = fn(); if (it.next) { lifecycle = it.next().value; lifecycles.push(lifecycle) } },
    get(key) { return services[key] }
  }, { queuePath, idleDelayMs: 60000, ...config })
  t.after(async () => {
    await Promise.all(lifecycles.map(fn => fn()))
    if (!existingDir) await rm(dir, { recursive: true, force: true })
  })
  if (!config.delayConnection) connect()
  const end = (run, kind = 'completed') => handlers['session/event']({ id: run.id }, { type: 'turn/end', data: { reason: { kind } } })
  const control = async (action = 'resume') => (await routes.control({ json: async () => ({ action }) })).json()
  const state = async () => (await routes.state()).json()
  return { dir, end, control, state, runs, routes, connect, unload: () => Promise.all(lifecycles.map(fn => fn())) }
}

test('only the active completed task plus idle advances once', async t => {
  const { end, control, state, runs } = await setup(t)
  end({ id: 'other' })
  assert.equal((await state()).paused, true)
  assert.equal(runs.length, 0)
  await Promise.all([control(), control()])
  assert.equal(runs.length, 1)
  end({ id: 'other' })
  end(runs[0]); end(runs[0])
  await control()
  assert.equal((await state()).counts.done, 0)
  runs[0].idle()
  await t.waitFor(() => assert.equal(runs.length, 2))
  assert.notEqual(runs[0].id, runs[1].id)
  assert.equal(runs[1].msg.source.taskIndex, 1)
  runs[1].idle()
  await control()
  assert.equal((await state()).counts.done, 1)
  end(runs[1])
  await t.waitFor(async () => assert.equal((await state()).counts.done, 2))
  assert.equal(runs.length, 2)
})

for (const reason of ['error', 'aborted', 'max-tokens']) {
  test(reason + ' stops without skipping the failed task', async t => {
    const { end, control, state, runs } = await setup(t)
    await control()
    runs[0].idle()
    end(runs[0], reason)
    assert.equal((await state()).paused, true)
    await control()
    assert.equal(runs[1].msg.source.taskIndex, 0)
  })
}

test('pause lets current task finish and resume starts the next', async t => {
  const { end, control, state, runs } = await setup(t)
  await control()
  await control('pause')
  end(runs[0]); runs[0].idle()
  await t.waitFor(async () => assert.equal((await state()).cursor, 1))
  assert.equal(runs.length, 1)
  await control()
  assert.equal(runs[1].msg.source.taskIndex, 1)
})

test('legacy progress never starts automatically or counts as verified completion', async t => {
  const { state, control, runs } = await setup(t, {}, { a: { cursor: 1, rounds: 1 }, b: { cursor: 0 } })
  assert.equal((await state()).tasks[0].status, 'sent')
  assert.equal(runs.length, 0)
  await control()
  assert.equal(runs[0].msg.source.taskIndex, 1)
})


test('round limit parks the queue until a new explicit start', async t => {
  const { state, control, runs, end } = await setup(t, { maxRounds: 1 })
  await control()
  end(runs[0]); runs[0].idle()
  await t.waitFor(async () => assert.equal((await state()).paused, true))
  assert.equal(runs.length, 1)
  await control()
  assert.equal(runs[1].msg.source.taskIndex, 1)
})

test('unload prevents a late idle notification from starting more work', async t => {
  const { unload, control, runs, end } = await setup(t)
  await control()
  end(runs[0])
  await unload()
  runs[0].idle()
  await new Promise(resolve => setImmediate(resolve))
  await unload()
  assert.equal(runs.length, 1)
})

test('late DSH connection registers the panel and accepts a new task without starting it', async t => {
  const { routes, connect, state, runs } = await setup(t, { delayConnection: true }, { old: { cursor: 2 } })
  assert.deepEqual(Object.keys(routes), [])
  connect()
  assert.deepEqual(Object.keys(routes).sort(), ['control', 'delete-task', 'projects', 'research', 'state', 'tasks'])
  assert.equal((await state()).counts.sent, 2)
  const request = new Request('http://localhost/api/auto-round/tasks', {
    method: 'POST', body: JSON.stringify({ prompt: '检查新增任务' })
  })
  const response = await routes.tasks(request)
  assert.equal(response.status, 200)
  const snapshot = await state()
  assert.equal(snapshot.tasks[2].prompt, '检查新增任务')
  assert.equal(snapshot.counts.pending, 1)
  assert.equal(runs.length, 0)
})

test('legacy completion is attributed only to the original automatic turn', async t => {
  const message = taskIndex => ({ type: 'user/message', data: { source: { kind: 'auto-round', taskIndex } } })
  const end = kind => ({ type: 'turn/end', data: { reason: { kind } } })
  const histories = {
    a: [message(0), end('completed')],
    b: [message(1), end('aborted'), { type: 'turn/start' }, end('completed')]
  }
  const storage = { async open(id, mode) {
    assert.equal(mode, 'read')
    return { read: async () => ({ events: histories[id] }), close() {} }
  } }
  const { state, runs, control } = await setup(t, { storage },
    { old: { cursor: 2, rounds: 2, deliveries: { 0: 'a', 1: 'b' } } })
  await control('pause')
  const snapshot = await state()
  assert.deepEqual(snapshot.tasks.map(task => task.status), ['done', 'stopped'])
  assert.equal(snapshot.counts.done, 1)
  assert.equal(snapshot.counts.stopped, 1)
  assert.equal(snapshot.counts.sent, 0)
  assert.equal(runs.length, 0)
})


async function researchSetup(t) {
  const api = await setup(t, { maxRounds: 1 }, { old: { cursor: 2, rounds: 2 } })
  await mkdir(join(api.dir, 'satrans'))
  const update = rows => writeFile(join(api.dir, 'satrans', 'BACKLOG.md'),
    '| ID | 状态 | 研究方向 |\n|---|---|---|\n' + rows.map(([id, status]) =>
      '| ' + id + ' | ' + status + ' | 实验方向。详细说明 |').join('\n'))
  await update([[30, 'pending'], [20, 'eligible'], [28, 'done（discard）'], [29, 'pending']])
  const save = () => api.routes.tasks({ json: async () => ({ prompt: '完成科研任务并记录。' }) })
  assert.equal((await save()).status, 200)
  return { ...api, update, save }
}

test('BACKLOG sets the batch, bypasses manual limit, and defers new ideas', async t => {
  const { state, runs, save, update, end, control } = await researchSetup(t)
  await save()
  assert.equal((await state()).counts.pending, 2)
  assert.equal(runs.length, 0)
  await control()
  assert.match(runs[0].msg.content[0].text, /完成科研任务并记录。.*#29/s)
  await update([[29, 'done（未晋级）'], [30, 'pending'], [31, 'pending']])
  end(runs[0]); runs[0].idle()
  await t.waitFor(() => assert.equal(runs.length, 2))
  assert.notEqual(runs[0].id, runs[1].id)
  assert.match(runs[1].msg.content[0].text, /完成科研任务并记录。.*#30/s)
  await update([[29, 'done'], [30, 'done'], [31, 'pending']])
  end(runs[1]); runs[1].idle()
  await t.waitFor(async () => assert.equal((await state()).paused, true))
  assert.equal(runs.length, 2)
  assert.equal((await state()).counts.done, 2)
  await control()
  assert.match(runs[2].msg.content[0].text, /#31/)
})

test('a completed conversation without a done row parks the research queue', async t => {
  const { state, runs, update, end, control } = await researchSetup(t)
  await control()
  end(runs[0]); runs[0].idle()
  await t.waitFor(async () => assert.equal((await state()).paused, true))
  assert.match((await state()).problem, /#29/)
  assert.equal((await state()).counts.done, 0)
  assert.equal(runs.length, 1)
  await update([[29,'done'], [30,'done']])
  await control()
  assert.equal(runs.length, 1)
  assert.equal((await state()).counts.pending, 0)
})

test('start re-reads the backlog and skips items already finished elsewhere', async t => {
  const { runs, update, control } = await researchSetup(t)
  await update([[29,'done'], [30,'pending']])
  await control()
  assert.equal(runs.length, 1)
  assert.match(runs[0].msg.content[0].text, /#30/)
})

test('pause retains one entry per pending idea and resume does not rerun a completed one', async t => {
  const { state, runs, update, control, end, save } = await researchSetup(t)
  await control()
  await control('pause')
  await update([[29,'done'], [30,'pending']])
  end(runs[0]); runs[0].idle()
  await t.waitFor(async () => assert.equal((await state()).counts.done, 1))
  await save()
  await save()
  assert.equal((await state()).counts.pending, 1)
  assert.equal(runs.length, 1)
  await control()
  assert.equal(runs.length, 2)
  assert.match(runs[1].msg.content[0].text, /#30/)
})

function continueRow(routes, index, sessionId) {
  return routes.control({ json: async () => ({ action: 'continue', index, sessionId }) })
}

test('historical continue stays in original session and does not consume another entry', async t => {
  const queue = { cursor: 1, legacy: 1, rounds: 0, deliveries: { 0: 'original' }, outcomes: { original: 'stopped' } }
  const { routes, runs, state, end } = await setup(t, {}, { queue })
  assert.equal((await continueRow(routes, 0, 'other')).status, 409)
  const results = await Promise.all([continueRow(routes, 0, 'original'), continueRow(routes, 0, 'original')])
  assert.deepEqual(results.map(r => r.status), [200, 409])
  assert.equal(runs.length, 1)
  assert.equal(runs[0].id, 'original')
  assert.deepEqual((await state()).tasks.map(t => t.status), ['running', 'pending'])
  end(runs[0]); runs[0].idle()
  await t.waitFor(async () => assert.equal((await state()).counts.done, 1))
  assert.equal((await state()).cursor, 1)
  assert.equal((await continueRow(routes, 0, 'original')).status, 409)
  assert.equal(runs.length, 1)
})

test('continue an aborted research turn, verify done, then start the next in a fresh session', async t => {
  const { control, state, runs, end, routes, update } = await researchSetup(t)
  await control()
  end(runs[0], 'aborted')
  const row = (await state()).tasks[2]
  assert.equal(row.status, 'stopped')
  assert.equal((await continueRow(routes, 2, row.sessionId)).status, 200)
  assert.equal(runs[1].id, runs[0].id)
  assert.match(runs[1].msg.content[0].text, /#29/)
  await update([[29, 'done'], [30, 'pending']])
  end(runs[1]); runs[1].idle()
  await t.waitFor(() => assert.equal(runs.length, 3))
  assert.notEqual(runs[2].id, runs[0].id)
  assert.match(runs[2].msg.content[0].text, /#30/)
})

test('busy original session is never sent a continuation', async t => {
  const { control, end, routes, runs } = await setup(t, { agentStatus: (_, count) => count ? 'running' : 'idle' })
  await control()
  end(runs[0], 'aborted')
  assert.equal((await continueRow(routes, 0, runs[0].id)).status, 409)
  assert.equal(runs.length, 1)
})

test('parent list hides prompts and each new project owns its queue and progress', async t => {
  const { routes, state, runs, control, end } = await researchSetup(t)
  const request = (path, id, body) => routes[path](new Request('http://localhost/api/auto-round/' + path +
    '?project=' + id, body ? { method: 'POST', body: JSON.stringify(body) } : {}))
  const home = await (await routes.projects()).json()
  assert.equal(home[0].name, '脑机接口科研')
  assert.equal(home[0].ideas, 2)
  assert.equal(home[0].tasks, undefined)
  const { id } = await (await request('projects', 'main', { name: '数据整理' })).json()
  assert.ok(id)
  assert.equal((await request('projects', 'main', { name: '数据整理' })).status, 400)
  assert.equal((await request('tasks', 'missing', { prompt: 'wrong' })).status, 404)
  await request('tasks', id, { prompt: '整理数据' })
  assert.equal((await state()).counts.pending, 2)
  const child = await (await request('state', id)).json()
  assert.equal(child.counts.total, 1)
  assert.equal(child.research, undefined)
  await request('control', id, { action: 'resume' })
  assert.equal(runs[0].msg.content[0].text, '整理数据')
  assert.equal((await control()).error.includes('另一个大任务'), true)
  end(runs[0]); runs[0].idle()
  await t.waitFor(async () => assert.equal((await (await routes.projects()).json())[1].counts.done, 1))
  assert.equal((await state()).counts.done, 0)
})

test('a project retains its history and pending work across reload', async t => {
  const first = await setup(t)
  const { id } = await (await first.routes.projects({ method: 'POST', json: async () => ({ name: '实验报告' }) })).json()
  const call = (app, path, body) => app.routes[path](new Request('http://localhost/api/auto-round/' + path + '?project=' + id,
    body ? { method: 'POST', body: JSON.stringify(body) } : {}))
  await call(first, 'tasks', { prompt: '汇总' })
  await call(first, 'tasks', { prompt: '检查' })
  await call(first, 'control', { action: 'resume' })
  await call(first, 'control', { action: 'pause' })
  first.end(first.runs[0]); first.runs[0].idle()
  await t.waitFor(async () => assert.equal((await (await call(first, 'state')).json()).counts.done, 1))
  await first.unload()
  const second = await setup(t, {}, undefined, first.dir)
  const list = await (await second.routes.projects()).json()
  assert.equal(list[1].name, '实验报告')
  const restored = await (await call(second, 'state')).json()
  assert.equal(restored.tasks[0].sessionId, first.runs[0].id)
  assert.equal(restored.tasks[1].status, 'pending')
  assert.equal(restored.paused, true)
  assert.equal(second.runs.length, 0)
})

function projectRequest(api, name, body, id = 'main') {
  return api.routes[name](new Request('http://localhost/api/auto-round/' + name + '?project=' + id,
    body ? { method: 'POST', body: JSON.stringify(body) } : {}))
}

test('manual form persists the selected workspace and applies shared instructions after restart', async t => {
  const workspaces = []
  const first = await setup(t, { workspaces })
  const path = join(first.dir, 'second')
  await mkdir(path)
  workspaces.push({ id: 'second', path, title: '另一个工作区' })
  const choices = await (await first.routes.projects(new Request('http://localhost/api/auto-round/projects?setup=1'))).json()
  // The chooser also carries each Workspace directory, which the form shows
  // under the name in its menu.
  assert.deepEqual(choices[1], { id: 'second', name: '另一个工作区', cwd: path })
  const form = { name: '整理', content: '所有结论都要有出处', workspace: 'second', source: 'manual', items: '收集资料\r\n\n整理结果' }
  assert.equal((await projectRequest(first, 'projects', { ...form, workspace: 'unknown' })).status, 400)
  const { id } = await (await projectRequest(first, 'projects', form)).json()
  assert.equal(first.runs.length, 0)
  await first.unload()
  const second = await setup(t, { workspaces }, undefined, first.dir)
  const state = await (await projectRequest(second, 'state', null, id)).json()
  assert.equal(state.counts.pending, 2)
  assert.equal(state.instructions, form.content)
  assert.equal(second.runs.length, 0)
  await projectRequest(second, 'control', { action: 'resume' }, id)
  assert.equal(second.runs[0].cwd, path)
  assert.match(second.runs[0].msg.content[0].text, /所有结论都要有出处.*收集资料/s)
})

test('backlog form imports pending entries only, and creates no session until explicitly started', async t => {
  const api = await setup(t)
  const form = { name: '灵感', source: 'backlog', content: '记录结果', backlog: 'BACKLOG.md' }
  assert.equal((await projectRequest(api, 'projects', form)).status, 400)
  assert.equal((await projectRequest(api, 'projects', { ...form, backlog: '../BACKLOG.md' })).status, 400)
  await writeFile(join(api.dir, 'BACKLOG.md'), '| ID | 状态 | 说明 |\n|---|---|---|\n| 7 | done | 已完成 |\n| 8 | pending | 新任务 |')
  const { id } = await (await projectRequest(api, 'projects', form)).json()
  const state = await (await projectRequest(api, 'state', null, id)).json()
  assert.equal(state.counts.total, 1)
  assert.equal(state.tasks[0].ideaId, '8')
  assert.equal(state.research.template, form.content)
  assert.equal(state.paused, true)
  assert.equal(api.runs.length, 0)
  await projectRequest(api, 'control', { action: 'resume' }, id)
  assert.match(api.runs[0].msg.content[0].text, /记录结果.*只执行 BACKLOG.md 中的 #8/s)
})

test('Host reservation, activation, workspace membership and durable delivery in order', async t => {
  const trace = []
  const api = await setup(t, {
    sessionCwd: 'test-workspace',
    async onCreate(id, path) {
      const snapshot = JSON.parse(await readFile(path + '.state.json', 'utf8'))
      assert.equal(snapshot.sessions.queue.reservation.sessionId, id)
      trace.push('create')
    },
    waterfall(name, id, resolve) {
      assert.equal(name, 'schedule/resolve-agent')
      trace.push('activate')
      return resolve()
    },
    lookup(cwd) {
      assert.equal(cwd, 'test-workspace')
      return { attachSession(id) { trace.push('attach') } }
    },
    flush: async session => { trace.push('flush'); return true }
  })
  await api.control()
  assert.deepEqual(trace, ['create', 'activate', 'attach', 'flush'])
  const [receipt] = (await api.state()).history
  assert.equal(receipt.status, 'running')
  assert.ok(receipt.deliveredAt)
  assert.equal(receipt.messageId, api.runs[0].msg.id)
  await api.control('pause')
  api.end(api.runs[0]); api.runs[0].idle()
  await t.waitFor(async () => assert.equal((await api.state()).history[0].status, 'done'))
})

test('failed flush cannot advance, even with an immediate completed event', async t => {
  let api
  api = await setup(t, { flush: async () => {
    api.end(api.runs[0]); api.runs[0].idle()
    return false
  } })
  await api.control()
  const snapshot = await api.state()
  assert.equal(snapshot.paused, true)
  assert.equal(snapshot.cursor, 0)
  assert.equal(snapshot.history[0].status, 'stopped')
  assert.equal(snapshot.history[0].deliveredAt, undefined)
  assert.equal(api.runs.length, 1)
})

test('fresh session already busy cannot receive the task', async t => {
  const api = await setup(t, { agentStatus: () => 'running' })
  await api.control()
  assert.equal(api.runs.length, 0)
  assert.equal((await api.state()).paused, true)
})

test('retry keeps the previous receipt and its original conversation', async t => {
  const api = await setup(t)
  await api.control()
  api.end(api.runs[0], 'aborted')
  await api.control()
  const history = (await api.state()).history
  assert.deepEqual(history.map(r => r.status), ['running', 'stopped'])
  assert.equal(history[1].sessionId, api.runs[0].id)
  assert.notEqual(history[0].sessionId, history[1].sessionId)
})

test('reload verifies the saved message ID and does not replay completed turns', async t => {
  const api = await setup(t)
  await api.control()
  const { id, msg } = api.runs[0]
  await api.unload()
  const storage = { async open(sessionId, mode) {
    assert.equal(id, sessionId)
    assert.equal(mode, 'read')
    return { read: async () => ({ events: [
      { type: 'user/message', data: { id: msg.id } },
      { type: 'turn/end', data: { reason: { kind: 'completed' } } },
      { type: 'turn/start' }, { type: 'turn/end', data: { reason: { kind: 'aborted' } } }
    ] }), close() {} }
  } }
  const restored = await setup(t, { storage }, undefined, api.dir)
  const snapshot = await restored.state()
  assert.equal(snapshot.history[0].status, 'done')
  assert.equal(snapshot.cursor, 1)
  assert.equal(restored.runs.length, 0)
  await restored.control()
  assert.equal(restored.runs[0].msg.source.taskIndex, 1)
})

const labForm = { source: 'lab', name: '运动想象', goal: '提高泛化能力', content: '保持对照公平。' }
const header = '| ID | 状态 | 研究方向 |\n|---|---|---|\n'

test('autonomous DSH sessions initialize, experiment, review and repeat using one identical prompt', async t => {
  const api = await setup(t, { maxRounds: 1 })
  const { id } = await (await projectRequest(api, 'projects', labForm)).json()
  assert.ok(id)
  const state = async () => (await projectRequest(api, 'state', null, id)).json()
  const control = async action => projectRequest(api, 'control', { action }, id)
  const file = (name, value) => writeFile(join(api.dir, name), value)
  const dir = join(api.dir, '.dsh-research', id)
  const finish = async (phase, extra = {}, pause = false) => {
    const run = api.runs.at(-1)
    const { runId } = JSON.parse(await readFile(join(dir, 'RUN.json')))
    const count = api.runs.length
    await writeFile(join(dir, 'RESEARCH_STATE.json'), JSON.stringify({
      runId, status: 'completed', phase, title: phase, summary: '完成阶段', trainingPids: [],
      artifacts: ['FINDINGS.md'], ...extra
    }))
    api.end(run); api.end(run)
    assert.equal((await state()).lab.results.length, count - 1)
    run.idle()
    await t.waitFor(async () => {
      const s = await state()
      assert.equal(s.lab.results.length, count, s.problem)
      assert.equal(api.runs.length, pause ? count : count + 1, s.problem)
    }, { timeout: 20000 })
  }
  assert.equal((await state()).lab.stage, '初始化')
  assert.equal(api.runs.length, 0)
  assert.equal((await control('resume')).status, 200)
  assert.equal((await projectRequest(api,'research',labForm,id)).status,400)
  await file('BACKLOG.md', header + '| 92 | pending | 初始 |')
  await file('EXPERIMENT_PROTOCOL.md', '统一协议')
  await file('EXPERIMENT_LOG.md', '日志')
  await file('BEST_MODEL.md', '未测量')
  await file('FINDINGS.md', '发现')
  await finish('initialize')
  const experiment = async ideaId => {
    await file('BACKLOG.md', header + '| ' + ideaId + ' | done | 已验证 |')
    await file('EXPERIMENT_LOG.md', '结果' + ideaId)
    await file('metrics.json', '{"score":0.67}')
    await finish('experiment', { ideaId, metrics: {score:0.67}, artifacts: ['metrics.json'] })
  }
  await experiment('92')
  assert.equal((await state()).lab.stage, '总结与创新')
  await file('RESEARCH_SUMMARY.md','汇总和文献')
  await file('FINDINGS.md','复盘')
  await file('BACKLOG.md',header + '| 92 | done | 初始 |\n| 108 | pending | 新方向 |')
  await finish('review')
  await experiment('108')
  await file('RESEARCH_SUMMARY.md','汇总二')
  await file('FINDINGS.md','没有可行方向')
  await finish('review', {}, true)
  const s = await state()
  assert.equal(s.paused, true)
  assert.match(s.problem, /没有新增/)
  assert.equal(s.history.length, 5)
  assert.deepEqual(s.lab.results.map(r => r.sessionId), api.runs.map(r => r.id))
  assert.equal(new Set(api.runs.map(r => r.id)).size, 5)
  for (const run of api.runs) {
    assert.equal(run.msg.content[0].text, s.lab.effectivePrompt)
    assert.doesNotMatch(run.msg.content[0].text, /#92|#108|<auto_round>/)
    assert.match(run.msg.content[0].text, /保持对照公平/)
  }
  await api.unload()
  const reload = await setup(t, {}, null, api.dir)
  const restored = await (await projectRequest(reload, 'state', null, id)).json()
  assert.deepEqual(restored.lab.results, s.lab.results)
  assert.equal(reload.runs.length,0)
})

test('convert an existing queue in place and reject stale completions', async t => {
  const api = await setup(t)
  assert.equal((await projectRequest(api,'research',labForm)).status,400)
  await api.control()
  api.end(api.runs[0]); api.runs[0].idle()
  await t.waitFor(() => assert.equal(api.runs.length, 2))
  api.end(api.runs[1]); api.runs[1].idle()
  await t.waitFor(async () => assert.equal((await api.state()).paused,true))
  assert.equal((await projectRequest(api,'research',labForm)).status,200)
  const {lab} = await api.state()
  assert.equal(lab.base,2)
  await api.control()
  const run = api.runs.at(-1)
  await writeFile(join(api.dir,'.dsh-research',lab.id,'RESEARCH_STATE.json'), JSON.stringify({ runId:'stale' }))
  api.end(run); run.idle()
  await t.waitFor(async () => assert.match((await api.state()).problem, /不属于本轮/))
  const snapshot = await api.state()
  assert.equal(snapshot.paused,true)
  assert.equal(snapshot.cursor,2)
  assert.equal(snapshot.tasks[2].status,'stopped')
  assert.deepEqual(snapshot.tasks.map(row=>row.sessionId),api.runs.map(r=>r.id))
  assert.equal(api.runs.length,3)
})


test('isolated project ignores shared backlog, retries a failed stage, then respects pause', async t => {
  const api = await setup(t)
  await writeFile(join(api.dir, 'BACKLOG.md'),header + '| 77 | pending | 外部课题 |')
  const { id } = await (await projectRequest(api,'projects',{...labForm, memory:'isolated'})).json()
  const state = async () => (await projectRequest(api,'state',null,id)).json()
  const control = async body => projectRequest(api, 'control', body, id)
  const runFile = join(api.dir,'.dsh-research',id,'RUN.json')
  assert.deepEqual((await state()).lab.ideas,[])
  await control({action:'resume'})
  const first = api.runs[0]
  const initial = JSON.parse(await readFile(runFile))
  assert.equal(initial.memory,'research/' + id)
  assert.equal(initial.ready,false)
  const root = join(api.dir,initial.memory)
  await mkdir(root,{recursive:true})
  await writeFile(join(root, 'BACKLOG.md'),header + '| 1 | pending | 初始方向 |')
  for (const name of ['EXPERIMENT_LOG','BEST_MODEL','FINDINGS','EXPERIMENT_PROTOCOL']) {
    await writeFile(join(root, name+'.md'), '已准备')
  }
  api.end(first); first.idle()
  await t.waitFor(async () => assert.match((await state()).problem,/缺少本轮/))
  assert.equal((await control({ action:'continue', sessionId:first.id, index:0 })).status,200)
  const retry = JSON.parse(await readFile(runFile))
  assert.equal(retry.ready,false)
  assert.equal(retry.retry,true)
  assert.notEqual(retry.runId, initial.runId)
  assert.equal(api.runs[1].id, first.id)
  assert.equal(api.runs[1].msg.content[0].text,first.msg.content[0].text)
  assert.equal((await api.routes.control({json:async()=>({action:'resume'})})).status,409)
  await control({action:'pause'})
  await writeFile(join(api.dir,retry.stateFile),JSON.stringify({
    runId:retry.runId, title:'初始课题', phase:'initialize', status:'completed', summary:'已有基线',
    artifacts:[initial.memory+'/BEST_MODEL.md'],trainingPids:[]
  }))
  api.end(api.runs[1]);api.runs[1].idle()
  await t.waitFor(async()=>assert.equal((await state()).lab.results.length,1),{timeout:10000})
  const s = await state()
  assert.equal(api.runs.length,2)
  assert.equal(s.paused,true)
  assert.equal(s.lab.ideas[0].id,'1')
  assert.equal(s.history[1].status,'stopped')
  const edited = {...labForm,content:'修改科研要求',memory:s.lab.memory}
  assert.equal((await projectRequest(api,'research',edited,id)).status,200)
  assert.equal((await state()).lab.prompt, edited.content)
  assert.equal((await state()).lab.results.length,1)
})

test('reload rechecks the old mixed metrics failure once without starting another session', async t => {
  const reason = '实验缺少真实数值指标。'
  const endedAt = '2026-12-13T03:10:00.000Z'
  const receipt = {
    status:'stopped', reason, index:0, messageId:'attempt', sessionId:'original',
    deliveredAt:'2026-12-13T03:00:00.000Z', endedAt,
    round:{ runId:'original-run', started:1, pending:['9'], ready:true, known:['9'] }
  }
  const first = await setup(t, {}, {queue:{
    cursor:0, rounds:0, deliveries:{0:'original'}, inFlight:'attempt', receipts:[receipt],
    lab:{id:'example', memory:'.', reason, base:0, results:[], goal:'test', prompt:'test'}
  }})
  await first.unload()
  const control = join(first.dir,'.dsh-research','example')
  await mkdir(control,{recursive:true})
  await writeFile(join(first.dir,'BACKLOG.md'),header + '| 9 | done | A |')
  await writeFile(join(first.dir,'EXPERIMENT_LOG.md'),'experiment')
  await writeFile(join(first.dir,'EXPERIMENT_PROTOCOL.md'),'protocol')
  await writeFile(join(first.dir,'result.json'),'{"score":0.5}')
  const metrics = {score:0.5, passed:false}
  await writeFile(join(control,'RESEARCH_STATE.json'),JSON.stringify({
    runId:'original-run',status:'completed',phase:'experiment',ideaId:'9',title:'A',
    summary:'discard',metrics,trainingPids:[],artifacts:['result.json']
  }))
  for (let i=0;i<2;i++) {
    const api = await setup(t,{storage:{}},undefined,first.dir)
    const state = await api.state()
    assert.equal(state.problem,'')
    assert.equal(state.paused,true)
    assert.equal(state.cursor,1)
    assert.equal(state.lab.results.length,1)
    assert.deepEqual(state.lab.results[0].metrics,metrics)
    assert.equal(state.lab.results[0].endedAt,endedAt)
    assert.equal(state.history[0].status,'done')
    assert.equal(api.runs.length,0)
    await api.unload()
  }
})

test('empty project selects main; missing or malformed POST data has a useful error', async t => {
  const api = await setup(t)
  const state = await projectRequest(api,'state',null,'')
  assert.equal((await state.json()).counts.total,2)
  for (const body of [undefined,'{','null','[]']) {
    const res = await api.routes.projects(new Request('http://localhost/projects',{method:'POST',body}))
    assert.equal(res.status,400)
    assert.match((await res.json()).error,/JSON/)
  }
  assert.equal(api.runs.length,0)
})

test('bad legacy backlog keeps the snapshot available, then recovers after correction',async t=>{
  const api=await setup(t)
  await mkdir(join(api.dir,'satrans'))
  const path=join(api.dir,'satrans','BACKLOG.md')
  for(const [source,pattern] of [['bad',/表头/],[header+'|1|pending|A|\n|1|pending|B|',/编号重复/]]){
    await writeFile(path,source)
    const state=await api.state()
    assert.match(state.problem,pattern)
    assert.equal(state.tasks.length,2)
    assert.deepEqual(state.history,[])
    assert.equal(state.paused,true)
  }
  await writeFile(path,header+'|1|pending|A|')
  assert.equal((await api.state()).problem,'')
})

test('mount is opt-in for clean labs only, never an ordinary or unresolved queue', async t => {
  const queue = {cursor:0, rounds:0, deliveries:{}, lab:{id:'lab',memory:'.',base:0,results:[],goal:'x',prompt:'y'}}
  for (const [startOnMount,record] of [[true,undefined],[false,queue],[true,{...queue,userPaused:true}], [true,{...queue,inFlight:'old'}],
    [true,{...queue,reservation:{index:0}}],[true,{...queue,lab:{...queue.lab,reason:'blocked'}}]]) {
    const api=await setup(t,{startOnMount},record && {queue:record})
    assert.equal((await api.state()).paused,true)
    assert.equal(api.runs.length,0)
  }
  const api=await setup(t,{startOnMount:true},{queue})
  assert.equal((await api.state()).chainActive,true)
  assert.equal(api.runs.length,1)
})

test('bundle with no queuePath uses a registered workspace, no phantom main or automatic start',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'dsh-profile-'))
  const previous=process.env.DSH_HOME
  process.env.DSH_HOME=dir
  t.after(async()=>{
    if(previous===undefined)delete process.env.DSH_HOME
    else process.env.DSH_HOME=previous
    await rm(dir,{recursive:true,force:true})
  })
  const config={queuePath:'',workspaces:[{id:'local',title:'本机',path:dir}]}
  const api=await setup(t,config)
  assert.deepEqual(await (await api.routes.projects()).json(),[])
  const choices=await (await api.routes.projects(new Request('http://localhost/projects?setup=1'))).json()
  assert.deepEqual(choices,[{id:'local',name:'本机',cwd:dir}])
  const {id}=await (await projectRequest(api,'projects',{...labForm,workspace:'local'})).json()
  assert.ok(id)
  const snapshot=await (await projectRequest(api,'state',null,id)).json()
  assert.equal(snapshot.queuePath,join(dir,'auto-round','queue.json.'+id+'.json'))
  assert.equal(snapshot.lab.goal,labForm.goal)
  assert.equal(api.runs.length,0)
  await api.unload()
  const reload=await setup(t,config)
  assert.equal((await (await reload.routes.projects()).json())[0].id,id)
})

test('catalog write failure rolls back new project files and leaves main intact',async t=>{
  const api=await setup(t)
  await api.state()
  await mkdir(join(api.dir,'tasks.json.projects.json'))
  const res=await projectRequest(api,'projects',labForm)
  assert.equal(res.status,400)
  const {readdir}=await import('node:fs/promises')
  assert.deepEqual((await readdir(api.dir)).filter(name=>name.endsWith('.tmp') || /^tasks\.json\.[a-f0-9-]{36}\./.test(name)),[])
  assert.equal((await api.state()).counts.total,2)
})
