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
  const appends = []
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
          id, inbox: config.inbox, status: config.agentStatus?.(id, runs.length) ?? 'idle',
          session: { id, append(type, data) { appends.push({ id, type, data }) } }, whenIdle: () => idle.promise,
          followup(msg) {
            runs.push({ id, msg, cwd: locations.get(id), idle: idle.resolve, agent:this })
            handlers['session/event']({ id }, { type: 'user/message', data: msg })
          }
        } }
      }
    },
    ...(config.services ?? {})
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
  const start = run => handlers['session/event']({ id: run.id }, {type:'turn/start',data:{}})
  return { dir, handlers, start, end, control, state, runs, appends, routes, connect, unload: () => Promise.all(lifecycles.map(fn => fn())) }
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
  assert.deepEqual(Object.keys(routes).sort(), ['control', 'delete-task', 'library', 'memory', 'profile', 'projects', 'research', 'state', 'tasks'])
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
    const { runId, phase: expected } = JSON.parse(await readFile(join(dir, 'RUN.json')))
    assert.equal(expected, phase)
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
  await finish('review', { artifacts: [] })
  assert.deepEqual((await state()).lab.results.at(-1).artifacts, ['RESEARCH_SUMMARY.md', 'FINDINGS.md'])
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


test('research project stores and preserves the chosen permission across edits', async t => {
  const api = await setup(t)
  const { id } = await (await projectRequest(api, 'projects', { ...labForm, permission: 'danger-full-access' })).json()
  const state = async () => (await projectRequest(api, 'state', null, id)).json()
  assert.equal((await state()).permission, 'danger-full-access')
  // Editing without the field keeps the stored choice.
  assert.equal((await projectRequest(api, 'research', { ...labForm, content: '修改要求' }, id)).status, 200)
  const kept = await state()
  assert.equal(kept.permission, 'danger-full-access')
  assert.equal(kept.lab.prompt, '修改要求')
  // An explicit switch is accepted while paused.
  const switched = { ...labForm, content: '修改要求', permission: 'read-only' }
  assert.equal((await projectRequest(api, 'research', switched, id)).status, 200)
  assert.equal((await state()).permission, 'read-only')
  assert.equal(api.appends.length, 0)
})

test('task model, effort and teams survive edits, false and reset are distinct', async t => {
  const api = await setup(t)
  const modelSelection = {provider:'local',model:'A',reasoningEffort:'high'}
  const {id} = await (await projectRequest(api,'projects',{...labForm,modelSelection,teamEnabled:true})).json()
  const settings = async () => (await (await projectRequest(api,'state',null,id)).json()).lab
  const edit = patch => projectRequest(api,'research',{...labForm,...patch},id)
  assert.equal((await settings()).teamEnabled,true)
  assert.equal((await edit({teamEnabled:false})).status,200)
  assert.deepEqual((await settings()).modelSelection,modelSelection)
  assert.equal((await settings()).teamEnabled,false)
  assert.equal((await edit({teamEnabled:'false'})).status,400)
  assert.equal((await edit({modelSelection:{model:'B'}})).status,400)
  assert.equal((await edit({modelSelection:null,teamEnabled:null})).status,200)
  assert.equal((await settings()).modelSelection,undefined)
  assert.equal((await settings()).teamEnabled,undefined)
  assert.equal(api.runs.length,0)
})

test('reject an unknown permission choice without creating the project', async t => {
  const api = await setup(t)
  const response = await projectRequest(api, 'projects', { ...labForm, permission: 'root' })
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /权限无效/)
  const listed = await (await api.routes.projects(new Request('http://localhost/api/auto-round/projects'))).json()
  assert.deepEqual(listed.map(entry => entry.id), ['main'])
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

for(const legacyKnowledge of [false,true]) test('reload rechecks a round rejected by '+(legacyKnowledge?'legacy evidence arrays':'the current per-key metrics gate'), async t => {
  // Regression for the 2.1-era gate text: a string metric value ("7/9") parks
  // the chain with this reason; after the state file is corrected, one reload
  // must recheck the original artifacts and accept the round without a new
  // session. The reason must match lab.reason exactly, as the runner writes it.
  const reason = legacyKnowledge?'knowledge 仅用于实验，最多 20 条。需提供 kind（finding 或 method）、标题（≤180 字）、正文（≤5000 字）及本轮产物路径 evidence。':'实验指标仅支持有限数值或布尔值，请检查：ea_topo_improved_subjects'
  const receipt = {
    status:'stopped', reason, index:0, messageId:'attempt', sessionId:'original',turnCompleted:legacyKnowledge,
    deliveredAt:'2026-12-13T03:00:00.000Z', endedAt:'2026-12-13T03:10:00.000Z',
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
  const metrics = {score:0.5, improved:7, passed:true}
  await writeFile(join(control,'RESEARCH_STATE.json'),JSON.stringify({
    runId:'original-run',status:'completed',phase:'experiment',ideaId:'9',title:'A',
    summary:'passed',metrics,trainingPids:[],artifacts:['result.json'],
    knowledge:legacyKnowledge?[{kind:'finding',title:'test',body:'test',evidence:['result.json']}]:undefined
  }))
  const api = await setup(t,{storage:{}},undefined,first.dir)
  const state = await api.state()
  assert.equal(state.problem,'')
  assert.equal(state.paused,true)
  assert.equal(state.cursor,1)
  assert.equal(state.lab.results.length,1)
  assert.deepEqual(state.lab.results[0].metrics,metrics)
  if(legacyKnowledge) assert.equal(state.lab.results[0].knowledge[0].evidence,'result.json')
  assert.equal(state.history[0].status,'done')
  assert.equal(api.runs.length,0)
  await api.unload()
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

async function backgroundLab(t,config={}) {
  const api = await setup(t,config)
  const {id} = await (await projectRequest(api,'projects',labForm)).json()
  const state = async () => (await projectRequest(api,'state',null,id)).json()
  const control = (action,messageId) => projectRequest(api,'control',{action,messageId},id)
  const save = (name,data) => writeFile(join(api.dir,name),data)
  await save('BACKLOG.md',header+'| 1 | pending | A |')
  await save('EXPERIMENT_PROTOCOL.md','protocol')
  await save('EXPERIMENT_LOG.md','log')
  await control('resume')
  const dir = join(api.dir,'.dsh-research',id)
  const {runId} = JSON.parse(await readFile(join(dir,'RUN.json')))
  const marker = patch => writeFile(join(dir,'RESEARCH_STATE.json'),JSON.stringify({
    runId, phase:'experiment', ideaId:'1', status:'completed', title:'experiment', summary:'result',
    trainingPids:[], metrics:{accuracy:0.7}, artifacts:['result.json'], ...patch
  }))
  async function complete() {
    await save('BACKLOG.md',header+'| 1 | done | A |')
    await save('EXPERIMENT_LOG.md','experiment 1')
    await save('result.json','{"accuracy":0.7}')
    await marker({})
  }
  const edit = () => projectRequest(api,'research',{...labForm,content:'下一轮要求'},id)
  return {api,state,control,dir,runId,marker,complete,edit}
}

for (const pause of [true,false]) {
  test('idle while training retains the same session until its next completed turn, paused='+pause,async t=>{
    const {api,state,control,dir,runId,marker,complete,edit}=await backgroundLab(t)
    const run=api.runs[0]
    await marker({status:'running',trainingPids:[process.pid]})
    api.end(run); run.idle()
    await t.waitFor(async()=>assert.equal((await state()).lab.waiting,true))
    const pending=await state()
    assert.equal(pending.chainActive,true)
    assert.equal(pending.history[0].status,'waiting')
    assert.equal(pending.cursor,0)
    assert.equal(pending.problem,'')
    assert.equal(api.runs.length,1)
    assert.equal((await control('recheck',run.msg.id)).status,409)
    assert.equal((await state()).lab.waiting,true)
    await control('pause')
    assert.equal((await edit()).status,400)
    assert.equal((await state()).lab.prompt,labForm.content)
    assert.doesNotMatch(run.msg.content[0].text,/下一轮要求/)
    if(!pause) await control('resume')
    api.start(run)
    assert.equal((await state()).lab.waiting,false)
    await complete()
    api.end(run); api.end(run)
    await t.waitFor(async()=>assert.equal((await state()).cursor,1),{timeout:15000})
    const s=await state()
    assert.equal(s.lab.results.length,1)
    assert.equal(s.lab.results[0].sessionId,run.id)
    assert.equal(s.paused,pause)
    assert.equal(api.runs.length,pause?1:2)
    if(!pause) assert.equal(api.runs[1].msg.content[0].text,run.msg.content[0].text)
    else {
      assert.equal((await edit()).status,200)
      assert.equal((await state()).lab.prompt,'下一轮要求')
    }
    for(const name of ['RUN','STATE']) {
      assert.equal(JSON.parse(await readFile(join(dir,name+'-'+runId+'.json'))).runId,runId)
    }
  })
}

test('recheck accepts corrected evidence exactly once, without delivering a prompt',async t=>{
  const {api,state,control,marker,complete,edit}=await backgroundLab(t)
  const run=api.runs[0]
  await marker({phase:'review'})
  await control('pause')
  api.end(run); run.idle()
  await t.waitFor(async()=>assert.match((await state()).problem,/模型实验/))
  assert.equal((await edit()).status,200)
  const blocked=await state()
  assert.match(blocked.problem,/模型实验/)
  assert.equal(blocked.lab.recheckId,run.msg.id)
  assert.equal((await control('recheck','different')).status,409)
  await complete()
  assert.equal((await control('recheck',run.msg.id)).status,200)
  assert.equal((await control('recheck',run.msg.id)).status,409)
  const s=await state()
  assert.equal(s.lab.results.length,1)
  const library=await (await projectRequest(api,'library',null,s.lab.id)).json()
  assert.equal(library.docs['EXPERIMENT_LOG.md'],'experiment 1')
  assert.equal(library.ideas[0].status,'done')
  const memory=await (await projectRequest(api,'memory',{query:'#1',kind:'experiment'},s.lab.id)).json()
  assert.equal(memory.hits[0].run,s.lab.results[0].runId)
  const request=async body=>(await projectRequest(api,'memory',body,s.lab.id)).json()
  assert.equal((await request({action:'graph'})).nodes[0].id,'1')
  assert.equal((await request({action:'reviews'})).reviews[0].status,'limited')
  const {id:second}=await (await projectRequest(api,'projects',{...labForm,name:'另一个实验室',memory:'isolated'})).json()
  assert.equal((await request({action:'peers'})).peers[0].name,'另一个实验室')
  await request({action:'grant',peer:second,enabled:true})
  const transfer=()=>projectRequest(api,'memory',{action:'transfer',peer:s.lab.id,query:'#1',lexical:true},second)
  assert.equal((await (await transfer()).json()).hits[0].run,s.lab.results[0].runId)
  await request({action:'grant',peer:second,enabled:false})
  assert.equal((await transfer()).status,400)
  assert.deepEqual(await (await projectRequest(api,'library',null,'main')).json(),{})
  assert.equal(s.problem,'')
  assert.equal(s.paused,true)
  assert.equal(api.runs.length,1)
})

test('an incorrect artifact list gets one same-session repair, without echoing a path in the prompt',async t=>{
  const {api,state,marker,complete}=await backgroundLab(t)
  await complete()
  await marker({artifacts:['result.json','do-not-echo.csv']})
  api.end(api.runs[0]); api.runs[0].idle()
  await t.waitFor(()=>assert.equal(api.runs.length,2),{timeout:10000})
  const fix=api.runs[1]
  assert.equal(api.runs[0].id,fix.id)
  assert.match(fix.msg.content[0].text,/artifacts\[1\]/)
  assert.doesNotMatch(fix.msg.content[0].text,/do-not-echo/)
  api.start(fix)
  await marker({knowledge:[{kind:'method',title:'result',body:'check',evidence:['result.json']}]})
  api.end(fix); fix.idle()
  await t.waitFor(async()=>assert.equal((await state()).cursor,1),{timeout:10000})
  assert.equal((await state()).lab.results[0].knowledge[0].evidence,'result.json')
  await api.unload()
})

test('blocked experiments stay pending and do not request a submission correction',async t=>{
  const {api,state,marker}=await backgroundLab(t)
  await marker({status:'blocked',title:'Training error',summary:'coverage check failed'})
  api.end(api.runs[0]); api.runs[0].idle()
  await t.waitFor(async()=>assert.equal((await state()).paused,true),{timeout:10000})
  const s=await state()
  assert.equal(s.lab.blocked,'Training error')
  assert.equal(s.cursor,0)
  assert.equal(api.runs.length,1)
  assert.equal(s.lab.results.length,0)
  await api.unload()
})

test('scheduler corrects the same run once and advances automatically across two more boundaries',async t=>{
  const {api,state,dir,runId,marker,complete}=await backgroundLab(t)
  const first = api.runs[0]
  await complete()
  await marker({phase:'review'})
  api.end(first); api.end(first); first.idle()
  await t.waitFor(()=>assert.equal(api.runs.length,2),{timeout:10000})
  const fix = api.runs[1]
  assert.equal(fix.id,first.id)
  assert.match(fix.msg.content[0].text,/模型实验/)
  assert.equal((await state()).lab.correcting,true)
  assert.equal((await state()).problem,'')
  const request = async () => JSON.parse(await readFile(join(dir,'RUN.json')))
  assert.equal((await request()).runId,runId)
  api.start(fix)
  await marker({})
  api.end(fix); fix.idle()
  await t.waitFor(()=>assert.equal(api.runs.length,3),{timeout:10000})
  const review = api.runs[2]
  assert.notEqual(review.id,first.id)
  assert.equal((await request()).phase,'review')
  await writeFile(join(api.dir,'RESEARCH_SUMMARY.md'),'summary')
  await writeFile(join(api.dir,'FINDINGS.md'),'new')
  await writeFile(join(api.dir,'BACKLOG.md'),header+'| 1 | done | A |\n| 2 | pending | B |')
  await marker({runId:(await request()).runId,phase:'review',artifacts:[]})
  api.end(review); review.idle()
  await t.waitFor(()=>assert.equal(api.runs.length,4),{timeout:10000})
  assert.deepEqual((await request()).pending,['2'])
  assert.equal((await request()).retry,false)
  assert.equal((await state()).cursor,2)
  assert.equal((await state()).paused,false)
  assert.equal((await state()).problem,'')
})

test('failed correction parks once, then Start verifies the corrected result before dispatch',async t=>{
  const {api,state,dir,marker,complete,control}=await backgroundLab(t)
  await complete()
  await marker({metrics:{score:'0.7'}})
  api.end(api.runs[0]); api.runs[0].idle()
  await t.waitFor(()=>assert.equal(api.runs.length,2),{timeout:10000})
  const fix=api.runs[1]
  api.start(fix); api.end(fix); fix.idle()
  await t.waitFor(async()=>assert.equal((await state()).paused,true),{timeout:10000})
  assert.match((await state()).problem,/指标/)
  assert.equal((await state()).cursor,0)
  assert.equal(api.runs.length,2)
  await marker({})
  assert.equal((await control('resume')).status,200)
  const s=await state()
  assert.equal(s.cursor,1)
  assert.equal(s.problem,'')
  assert.equal(s.paused,false)
  assert.equal(api.runs.length,3)
  assert.notEqual(api.runs[2].id,fix.id)
  assert.equal(JSON.parse(await readFile(join(dir,'RUN.json'))).phase,'review')
})

test('a late experiment archive resolves a review retry once without accepting it as an experiment',async t=>{
  const first = await setup(t)
  await first.unload()
  const started = Date.now()-1000
  const reason='本轮应完成模型实验，请核对科研记录。'
  const attempt = (id,reason) => ({
    messageId:id, sessionId:'session-'+id, index:0, status:'stopped', reason,
    deliveredAt:new Date(started).toISOString(),endedAt:new Date().toISOString(),
    round:{runId:id,started,pending:['36'],ready:true,known:['36']}
  })
  const queue={cursor:0,rounds:0,userPaused:true,inFlight:'retry',deliveries:{0:'session-retry'},
    lab:{id:'lab',prompt:'prompt',memory:'.',goal:'goal',results:[],base:0,reason},
    receipts:[attempt('initial','训练进行中：后台任务'),attempt('retry',reason)]}
  const control=join(first.dir,'.dsh-research','lab')
  await mkdir(control,{recursive:true})
  await writeFile(join(first.dir,'tasks.json.state.json'),JSON.stringify({sessions:{queue}}))
  await writeFile(join(first.dir,'BACKLOG.md'),header+'| 36 | done | A |\n| 38 | pending | B |')
  await writeFile(join(first.dir,'EXPERIMENT_LOG.md'),'log')
  await writeFile(join(first.dir,'EXPERIMENT_PROTOCOL.md'),'protocol')
  await writeFile(join(first.dir,'result.json'),'{"score":1}')
  const review={runId:'retry',status:'completed',phase:'review'}
  const experiment={runId:'initial',phase:'experiment',status:'completed',ideaId:'36',
    title:'A',summary:'discard',metrics:{score:1},artifacts:['result.json'],trainingPids:[]}
  await writeFile(join(control,'RESEARCH_STATE.json'),JSON.stringify(review))
  for(const token of ['unrelated','initial','initial']) {
    await writeFile(join(control,'STATE-initial.json'),JSON.stringify({...experiment,runId:token}))
    const api=await setup(t,{storage:{}},null,first.dir)
    const s=await api.state()
    assert.equal(s.paused,true)
    assert.equal(api.runs.length,0)
    if(token==='unrelated') {
      assert.equal(s.cursor,0)
      assert.equal(s.problem,reason)
    } else {
      assert.equal(s.cursor,1)
      assert.equal(s.problem,'')
      assert.equal(s.lab.results.length,1)
      assert.equal(s.lab.results[0].sessionId,'session-initial')
      assert.equal(s.tasks[0].sessionId,'session-initial')
      assert.equal(s.history[0].resolvedBy,'initial')
      assert.equal(s.history[1].status,'done')
      assert.deepEqual(JSON.parse(await readFile(join(control,'STATE-retry.json'))),review)
    }
    await api.unload()
  }
})

test('max-tokens resumes inside the same research run and verifies just once',async t=>{
  const {api,state,control,complete,runId,dir}=await backgroundLab(t)
  const run=api.runs[0]
  api.end(run,'max-tokens'); api.end(run,'max-tokens')
  assert.equal(api.runs.length,1)
  run.idle()
  await t.waitFor(()=>assert.equal(api.runs.length,2))
  const next=api.runs[1]
  assert.equal(next.id,run.id)
  assert.match(next.msg.content[0].text,/^继续/)
  assert.equal(JSON.parse(await readFile(join(dir,'RUN.json'))).runId,runId)
  const mid=await state()
  assert.equal(mid.lab.autoContinues,1)
  assert.equal(mid.history.length,1)
  assert.equal(mid.history[0].messageId,run.msg.id)
  assert.equal(mid.cursor,0)
  await control('pause')
  await complete()
  api.end(next)
  await t.waitFor(async()=>assert.equal((await state()).cursor,1),{timeout:10000})
  assert.equal(api.runs.length,2)
  assert.equal((await state()).lab.results[0].runId,runId)
})

test('a new turn before idle supersedes the pending token continuation',async t=>{
  const {api,state,control,complete}=await backgroundLab(t)
  const run=api.runs[0]
  api.end(run,'max-tokens')
  api.start(run)
  run.idle()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(api.runs.length,1)
  assert.equal((await state()).chainActive,true)
  await control('pause')
  await complete()
  api.end(run)
  await t.waitFor(async()=>assert.equal((await state()).cursor,1),{timeout:10000})
  assert.equal(api.runs.length,1)
})

test('queued background notifications take priority over token continuation',async t=>{
  const inbox={hasPending:false}
  const {api,state}=await backgroundLab(t,{inbox})
  const run=api.runs[0]
  api.end(run,'max-tokens')
  inbox.hasPending=true
  run.idle()
  await new Promise(resolve=>setImmediate(resolve))
  const s=await state()
  assert.equal(s.chainActive,true)
  assert.equal(s.lab.autoContinues,0)
  assert.equal(api.runs.length,1)
})

test('three auto continuations cap spend; manual continuation keeps the original token',async t=>{
  const {api,state,runId,dir}=await backgroundLab(t)
  const run=api.runs[0]
  for(let i=0;i<4;i++) {
    api.end(api.runs[i],'max-tokens')
    api.runs[i].idle()
    if(i<3) await t.waitFor(()=>assert.equal(api.runs.length,i+2))
  }
  await t.waitFor(async()=>assert.match((await state()).problem,/已自动续写 3 次/))
  assert.equal(api.runs.length,4)
  assert.equal((await state()).paused,true)
  const id=(await state()).lab.id
  const res=await projectRequest(api,'control',{action:'continue',index:0,sessionId:run.id},id)
  assert.equal(res.status,200)
  assert.equal(api.runs.length,5)
  assert.ok(api.runs.every(r=>r.id===run.id))
  assert.equal(JSON.parse(await readFile(join(dir,'RUN.json'))).runId,runId)
  assert.equal((await state()).history[0].continuations.at(-1).manual,true)
})

test('reload recognizes a manually completed post-limit experiment without sending messages',async t=>{
  const {api,state,control,complete}=await backgroundLab(t)
  const {id}= (await state()).lab
  const run=api.runs[0]
  await control('pause')
  api.end(run,'max-tokens')
  run.idle()
  await t.waitFor(async()=>assert.equal((await state()).history[0].status,'stopped'))
  assert.equal(api.runs.length,1)
  await api.unload()
  await complete()
  const events=[
    {type:'user/message',data:{id:run.msg.id}},
    {type:'turn/end',data:{reason:{kind:'max-tokens'}}},
    {type:'turn/start',data:{}},
    {type:'user/message',data:{id:'manual',source:{kind:'user'}}},
    {type:'turn/end',data:{reason:{kind:'completed'}}}
  ]
  const storage={open:async()=>({read:async()=>({events}),close(){}})}
  const restored=await setup(t,{storage},null,api.dir)
  const s=await (await projectRequest(restored,'state',null,id)).json()
  assert.equal(s.cursor,1)
  assert.equal(s.paused,true)
  assert.equal(s.history[0].status,'done')
  assert.equal(restored.runs.length,0)
})

test('recover empty review and later completed experiments atomically, without replaying training', async t => {
  const first = await setup(t)
  await first.unload()
  const started = Date.now() - 10000
  const reason = '本轮应完成总结与创新，请核对科研记录。'
  const attempts = ['review','a','b'].map((id, i) => ({
    messageId:id, sessionId:'session-'+id, index:0, status:'stopped', turnCompleted:true,
    reason:i ? reason : '缺少科研产物清单。', startedAt:new Date(started+i*1000).toISOString(),
    deliveredAt:new Date(started+i*1000).toISOString(), endedAt:new Date(started+i*1000+500).toISOString(),
    round:{runId:id,started,pending:[],ready:true,known:['1']}
  }))
  const aborted = { ...attempts[2], messageId:'interrupted', sessionId:'session-interrupted',
    round:{...attempts[2].round,runId:'interrupted'}, reason:'aborted',turnCompleted:false,
    startedAt:new Date(started+1600).toISOString(), deliveredAt:new Date(started+1601).toISOString(),
    endedAt:new Date(started+1900).toISOString() }
  const queue = {cursor:0,rounds:0,userPaused:true,inFlight:'b',deliveries:{0:'session-b'},
    lab:{id:'lab',prompt:'prompt',memory:'.',goal:'goal',results:[],base:0,reason}, receipts:attempts}
  const control = join(first.dir,'.dsh-research','lab')
  await mkdir(control,{recursive:true})
  const save = (file, text) => writeFile(join(first.dir,file),text)
  await save('tasks.json.state.json', JSON.stringify({sessions:{queue}}))
  await save('BACKLOG.md',header+'| 2 | done | A |\n| 3 | done | B |\n| 4 | pending | C |')
  for (const name of ['EXPERIMENT_LOG','EXPERIMENT_PROTOCOL','RESEARCH_SUMMARY','FINDINGS']) await save(name+'.md',name)
  for (const [i, r] of attempts.entries()) {
    const runId = r.messageId
    await save(runId+'.json','{"score":1}')
    await writeFile(join(control,'STATE-'+runId+'.json'),JSON.stringify({runId, phase:i?'experiment':'review',
      status:'completed',title:runId,summary:'ok',trainingPids:[],artifacts:i?[runId+'.json']:[],
      ...(i && {ideaId:String(i+1), metrics:{score:1}})}))
  }
  for (const mode of ['unmatched','interrupted','retry','reloaded']) {
    const valid = mode !== 'unmatched'
    const interrupted = mode === 'interrupted'
    if (interrupted || mode === 'retry') {
      const receipts = [attempts[0], attempts[1], aborted]
      if (!interrupted) receipts.push(attempts[2])
      const last = receipts.at(-1)
      await save('tasks.json.state.json',JSON.stringify({sessions:{queue:{...queue,receipts,
        inFlight:last.messageId,deliveries:{0:last.sessionId},lab:{...queue.lab,reason:last.reason}}}}))
      await save('BACKLOG.md',header+'| 2 | done | A |\n| 3 | '+(interrupted?'pending':'done')+' | B |\n| 4 | pending | C |')
    }
    const storage = {open:async id => ({close(){}, read:async () => ({events:[
      {type:'user/message',data:{id:valid || id==='session-b' ? id.slice(8) : 'wrong'}},
      {type:'tool/result',data:{message:{content:[{text:(id==='session-a'?'1: | 2 | pending | A |\n':'')+
        '| 3 | pending | B |\n| 4 | pending | C |'}]}}},
      {type:'turn/end',data:{reason:{kind:id==='session-interrupted'?'aborted':'completed'}}}
    ]})})}
    const api = await setup(t,{storage},null,first.dir)
    const s = await api.state()
    assert.equal(s.cursor, interrupted ? 2 : valid ? 3 : 0)
    assert.equal(s.rounds, s.cursor)
    assert.equal(s.paused, true)
    assert.equal(s.problem, interrupted ? 'aborted' : valid ? '' : reason)
    assert.equal(api.runs.length,0)
    assert.deepEqual(s.lab.results.map(r=>r.runId), ['review','a','b'].slice(0,s.cursor))
    const saved = JSON.parse(await readFile(join(first.dir,'tasks.json.state.json'))).sessions.queue
    assert.equal(saved.userPaused,true)
    assert.equal(saved.inFlight,interrupted ? 'interrupted' : valid ? undefined : 'b')
    if (valid) {
      assert.deepEqual(saved.deliveries,{0:'session-review',1:'session-a',2:interrupted?'session-interrupted':'session-b'})
      assert.equal(saved.receipts[2].status,'stopped')
      assert.equal(saved.receipts[2].reason,'aborted')
      assert.equal(saved.receipts[2].index,2)
      assert.deepEqual(saved.receipts.at(-1).round.pending,['3','4'])
    }
    await api.unload()
  }
})

test('rename a paused research project without losing its identity after restart',async t=>{
  const api=await setup(t)
  const {id}=await (await projectRequest(api,'projects',labForm)).json()
  await projectRequest(api,'projects',{...labForm,name:'已占用'})
  const rename=name=>projectRequest(api,'research',{...labForm,name},id)
  for(const name of ['已占用','   ','a'.repeat(61)]) assert.equal((await rename(name)).status,400)
  assert.equal((await (await rename('  新名称  ')).json()).name,'新名称')
  await api.unload()
  const again=await setup(t,{},undefined,api.dir)
  const entry=(await (await again.routes.projects()).json()).find(p=>p.id===id)
  assert.equal(entry.name,'新名称')
  const {lab}=await (await projectRequest(again,'state',null,id)).json()
  assert.equal(lab.name,entry.name)
  assert.equal(lab.id,id)
  assert.equal(again.runs.length,0)
})

test('custom lab templates survive reload and control all three outgoing messages',async t=>{
  const first=await setup(t)
  const {id}=await (await projectRequest(first,'projects',labForm)).json()
  const promptTemplates={main:'{{goal}}\n{{prompt}}\n自定义运行约定',correction:'补正 {{reason}}',continuation:'自定义续写'}
  assert.equal((await projectRequest(first,'research',{...labForm,promptTemplates},id)).status,200)
  await first.unload()
  const api=await setup(t,{},undefined,first.dir)
  const state=async()=> (await projectRequest(api,'state',null,id)).json()
  const lab=(await state()).lab
  assert.deepEqual(lab.promptTemplates,promptTemplates)
  assert.equal(lab.effectivePrompt,[labForm.goal,labForm.content,'自定义运行约定'].join('\n'))
  await projectRequest(api,'control',{action:'resume'},id)
  const run=api.runs[0]
  assert.equal(run.msg.content[0].text,lab.effectivePrompt)
  api.end(run,'max-tokens');run.idle()
  await t.waitFor(()=>assert.equal(api.runs.length,2))
  const next=api.runs[1]
  assert.equal(next.msg.content[0].text,promptTemplates.continuation)
  const dir=join(api.dir,'.dsh-research',id)
  const {runId}=JSON.parse(await readFile(join(dir,'RUN.json')))
  await writeFile(join(dir,'RESEARCH_STATE.json'),JSON.stringify({runId,status:'completed',phase:'experiment',trainingPids:[]}))
  api.end(next);next.idle()
  await t.waitFor(()=>assert.equal(api.runs.length,3))
  const text=api.runs[2].msg.content[0].text
  assert.match(text,/^补正 /)
  assert.ok(!text.includes('{{reason}}'))
  const history=(await state()).history[0]
  assert.equal(history.prompt,lab.effectivePrompt)
  assert.equal(history.correction.prompt,text)
  assert.equal(history.continuations[0].prompt,promptTemplates.continuation)
})

test('new INR lab calls the model for its display profile and can regenerate it', async t => {
  const requests = []
  const answers = [
    {
      kind: 'inr', label: '无损 INR 压缩', summary: '逐像素无损前提下压缩字节与耗时。',
      primary: 'model_bytes', chart: { metric: 'model_bytes', title: '单图模型字节', note: '越低越好' },
      dimensions: [{ id: 'size', title: '存储体积', hint: '模型与总包字节分开统计' }],
      metrics: [{ key: 'model_bytes', label: '模型字节', unit: 'B', better: 'lower', dimension: 'size' }],
      modelDesign: { title: 'INR 编解码链路', summary: '训练、压缩、独立解码', stages: [{ name: '训练', detail: '拟合单图 INR' }], checkpoints: ['逐像素零差'] },
    },
    {
      kind: 'inr', label: '无损 INR 压缩（重识别）',
      primary: 'T_total_s', chart: { metric: 'T_total_s', title: '端到端耗时', note: '越低越好' },
      dimensions: [{ id: 'speed', title: '耗时与加速', hint: '端到端' }],
      metrics: [
        { key: 'T_total_s', label: '端到端耗时', unit: 's', better: 'lower', dimension: 'speed' },
      ],
      modelDesign: { title: '修订设计', stages: [{ name: '验收', detail: '配对计时' }], checkpoints: [] },
    },
  ]
  const services = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'local', model: 'deepseek-chat' }) },
    llm: {
      listProviders: () => [],
      async *stream(options) {
        const index = requests.push(options) - 1
        yield { type: 'reasoning-delta', text: '...' }
        yield { type: 'text-delta', text: '```json\n' + JSON.stringify(answers[Math.min(index, answers.length - 1)]) + '\n```' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }
  const api = await setup(t, { services })
  const form = { source: 'lab', name: 'INR 无损图像表示与压缩', goal: '逐像素无损地降低字节与耗时', content: '按协议验收。', memory: '.' }
  const created = await projectRequest(api, 'projects', form)
  assert.equal(created.status, 200)
  const { id } = await created.json()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].provider, 'local')
  assert.equal(requests[0].model, 'deepseek-chat')
  const prompt = requests[0].messages[0].content[0].text
  assert.match(prompt, /INR 无损图像表示与压缩/)
  assert.match(prompt, /逐像素无损地降低字节与耗时/)
  const state = await (await projectRequest(api, 'state', null, id)).json()
  assert.equal(state.lab.metricProfile.source, 'llm')
  assert.equal(state.lab.metricProfile.label, '无损 INR 压缩')
  assert.equal(state.lab.metricProfile.chart.metric, 'model_bytes')
  assert.deepEqual(state.lab.metricProfile.dimensions.map(d => d.title), ['存储体积'])
  assert.equal(state.lab.metricProfile.modelDesign.title, 'INR 编解码链路')
  const refreshed = await (await projectRequest(api, 'profile', {}, id)).json()
  assert.equal(refreshed.ok, true)
  assert.equal(refreshed.source, 'llm')
  assert.equal(requests.length, 2)
  const after = await (await projectRequest(api, 'state', null, id)).json()
  assert.equal(after.lab.metricProfile.label, '无损 INR 压缩（重识别）')
  assert.equal(after.lab.metricProfile.chart.metric, 'T_total_s')

  // EEG labs keep their built-in panel profile and never spend a model call.
  const eeg = await projectRequest(api, 'projects', { source: 'lab', name: '脑机接口科研', goal: '运动想象 EEG 解码', content: '按协议。', memory: '.' })
  const eegId = (await eeg.json()).id
  assert.equal(requests.length, 2)
  const eegState = await (await projectRequest(api, 'state', null, eegId)).json()
  assert.equal(eegState.lab.metricProfile.kind, 'eeg')
  assert.equal(eegState.lab.metricProfile.metrics.length, 0)
})

test('aborted chat with live trainer retains round and resumes without second delivery',async t=>{
  const {api,state,control,marker,dir,runId}=await backgroundLab(t)
  await marker({status:'running',trainingPids:[process.pid]})
  api.end(api.runs[0],'aborted')
  await t.waitFor(async()=>assert.equal((await state()).lab.waiting,true))
  assert.equal((await state()).paused,false)
  await control('pause')
  assert.equal((await state()).paused,true)
  await control('resume')
  assert.equal((await state()).chainActive,true)
  assert.equal((await state()).problem,'')
  assert.equal(api.runs.length,1)
  assert.equal(JSON.parse(await readFile(join(dir,'RUN.json'))).runId,runId)
})

test('resume reconnects a stopped receipt to its original live trainer',async t=>{
  const {api,state,control,marker,dir,runId}=await backgroundLab(t)
  api.end(api.runs[0],'aborted')
  await t.waitFor(async()=>assert.equal((await state()).paused,true))
  await marker({status:'running',trainingPids:[process.pid]})
  assert.equal((await control('resume')).status,200)
  assert.equal((await state()).lab.waiting,true)
  assert.equal((await state()).paused,false)
  assert.equal(api.runs.length,1)
  assert.equal(JSON.parse(await readFile(join(dir,'RUN.json'))).runId,runId)
})

test('context overflow compacts once and keeps the original experiment',async t=>{
  let calls=0
  const {api,state,runId}=await backgroundLab(t,{services:{compaction:{async compactNow(){calls++;return {summarySeq:12}}}}})
  const first=api.runs[0]
  const error={code:'context_length_exceeded'}
  const overflow=()=>{
    api.handlers['agent/error']({agent:first.agent,error})
    api.handlers['session/event']({id:first.id},{type:'turn/end',data:{reason:{kind:'error',error}}})
  }
  overflow();first.idle()
  await t.waitFor(()=>assert.equal(api.runs.length,2))
  assert.equal(api.runs[1].id,first.id)
  assert.ok(api.runs[1].msg.content[0].text.includes(runId))
  overflow()
  await t.waitFor(async()=>assert.equal((await state()).paused,true))
  assert.equal(calls,1)
  assert.equal(api.runs.length,2)
})

test('stream silence recovers once, never during a tool wait',async t=>{
  const {api,state}=await backgroundLab(t)
  const first=api.runs[0], agent=first.agent
  agent.status='running'
  let cancellations=0
  agent.cancel=(reason,opts)=>{
    assert.equal(opts.keepInbox,true)
    cancellations++
    agent.status='idle'
    api.handlers['session/event']({id:first.id},{type:'turn/end',data:{reason:{kind:'aborted',reason}}})
    first.idle()
  }
  t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()})
  const frame=type=>api.handlers['agent/assistant-stream']({agent,frame:{attemptId:'a',type}})
  frame('start');frame('end')
  t.mock.timers.tick(700000)
  assert.equal(cancellations,0)
  frame('start')
  t.mock.timers.tick(500000)
  frame('chunk')
  t.mock.timers.tick(100001)
  assert.equal(cancellations,0)
  t.mock.timers.tick(500000)
  t.mock.timers.reset()
  assert.equal(cancellations,1)
  await t.waitFor(()=>assert.equal(api.runs.length,2))
  assert.equal((await state()).history[0].continuations[0].cause,'stall')
})

test('training already exited on turn end still gets a single closeout',async t=>{
  const {api,state,marker}=await backgroundLab(t)
  await marker({status:'running',trainingPids:[2147483646]})
  t.mock.timers.enable({apis:['setTimeout']})
  api.end(api.runs[0]);api.runs[0].idle()
  await t.waitFor(async()=>assert.equal((await state()).lab.waiting,true))
  t.mock.timers.tick(10001)
  t.mock.timers.reset()
  await t.waitFor(()=>assert.equal(api.runs.length,2))
  assert.match(api.runs[1].msg.content[0].text,/禁止重复启动/)
})

test('PID overlap retries verification with original evidence and retains failure',async t=>{
  const {api,state,marker,complete,control}=await backgroundLab(t)
  await complete()
  await marker({trainingPids:[process.pid]})
  t.mock.timers.enable({apis:['setTimeout']})
  api.end(api.runs[0]);api.runs[0].idle()
  await t.waitFor(async()=>assert.equal((await state()).history[0].acceptanceFailures?.length,1))
  await control('pause')
  await marker({})
  t.mock.timers.tick(10001)
  t.mock.timers.reset()
  await t.waitFor(async()=>assert.equal((await state()).cursor,1),{timeout:10000})
  assert.equal(api.runs.length,1)
  assert.equal((await state()).history[0].acceptanceFailures[0].transient,true)
})

test('output limit checks the completed marker before sending any continuation',async t=>{
  const {api,state,complete,control}=await backgroundLab(t)
  await complete()
  await control('pause')
  api.end(api.runs[0],'max-tokens')
  api.runs[0].idle()
  await t.waitFor(async()=>assert.equal((await state()).cursor,1),{timeout:10000})
  assert.equal(api.runs.length,1)
  assert.equal((await state()).paused,true)
})

test('context error during active training waits instead of starting compaction or training',async t=>{
  const {api,state,marker}=await backgroundLab(t)
  const first=api.runs[0]
  await marker({status:'running',trainingPids:[process.pid]})
  api.handlers['session/event']({id:first.id},{type:'turn/end',data:{reason:{kind:'error',error:{message:'context window exceeded'}}}})
  first.idle()
  await t.waitFor(async()=>assert.equal((await state()).lab.waiting,true))
  assert.equal(api.runs.length,1)
})

async function interruptedResearch(t) {
  const lab=await backgroundLab(t)
  const {api,marker,state}=lab
  await marker({status:'running',trainingPids:[2147483646]})
  t.mock.timers.enable({apis:['setTimeout']})
  api.handlers['agent/disposed']({agent:api.runs[0].agent})
  await t.waitFor(async()=>assert.equal((await state()).history[0].reason,'会话关闭'))
  await state()
  return lab
}

for(const decision of ['hold','restart','finalize','stale','alive']) {
  test('interrupted experiment diagnosis '+decision,async t=>{
    const {api,state,marker,dir,runId,complete,control}=await interruptedResearch(t)
    t.mock.timers.tick(15001)
    t.mock.timers.reset()
    await t.waitFor(()=>assert.equal(api.runs.length,2),{timeout:10000})
    const triage=api.runs[1]
    const d=(await state()).history[0].recovery
    assert.notEqual(triage.id,api.runs[0].id)
    assert.equal(d.stage,'diagnose')
    assert.equal(d.attempt,1)
    assert.equal(JSON.parse(await readFile(join(dir,'RUN.json'))).runId,runId)
    if(decision==='alive') await marker({status:'running',trainingPids:[process.pid]})
    await writeFile(join(api.dir,d.file),JSON.stringify({
      token:decision==='stale'?'wrong':d.token, runId,ideaId:'1',
      decision:['alive','stale'].includes(decision)?'restart':decision,reason:'checked'
    }))
    api.end(triage);triage.idle()
    if(['hold','alive','stale'].includes(decision)){
      await t.waitFor(async()=>assert.equal((await state()).paused,true))
      assert.equal(api.runs.length,2)
      assert.equal((await state()).cursor,0)
    } else {
      await t.waitFor(()=>assert.equal(api.runs.length,3),{timeout:10000})
      assert.equal(api.runs[2].id,triage.id)
      assert.match(api.runs[2].msg.content[0].text,decision==='restart'?/仅恢复未完成作业/:/禁止启动任何训练/)
      await control('pause')
      await complete()
      api.end(api.runs[2])
      await t.waitFor(async()=>assert.equal((await state()).cursor,1),{timeout:10000})
      assert.equal((await state()).lab.results.length,1)
    }
  })
}

test('pause cancels scheduled automatic diagnosis',async t=>{
  const {api,control,state}=await interruptedResearch(t)
  await control('pause')
  t.mock.timers.tick(60001)
  t.mock.timers.reset()
  await state()
  assert.equal(api.runs.length,1)
})
