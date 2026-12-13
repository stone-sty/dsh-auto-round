import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'
import test from 'node:test'

test('list buttons open the selected session and continue only stopped rows', async () => {
  const tasks = ['done', 'stopped', 'pending'].map((status, index) => ({
    index, status, sessionId: index < 2 ? 'chat-' + index : null, prompt: 'test'
  }))
  const state = { tasks, paused: true, sessionMode: 'new' }
  state.history = [{ index: 0, sessionId: 'earlier', status: 'done', title: '之前的投递', prompt: '当时的内容' }]
  let view = null, panel, opened, sent, history = false
  const buttons = []
  const react = {
    useCallback: fn => fn, useEffect() {},
    createElement(type, props, ...children) {
      if (type.name === 'Detail') return type(props)
      if (type.name === 'ProjectList') return type(props)
      if (typeof type === 'function') return type(props)
      if (type === 'button') buttons.push({ ...props, label: children[0] })
    }
  }
  const host = {
    remoteAccess: { whenAccess(key, fn) { Array.from(fn()) } },
    slots: {
      inject(key, fn) { fn() },
      register(slot, component) { if (slot.name === 'main') panel = () => {
        let hook = 0
        react.useState = value => {
          hook++
          if (hook === 1) return [view, v => { view = v }]
          if (view && hook === 5) return [history, value => { history = value }]
          if (hook === 2) return [view ? state : [{ id: 'main', name: '脑机接口科研', counts: { done: 1, total: 3 } }], () => {}]
          return [value, () => {}]
        }
        buttons.length = 0
        component(slot.inject())
      } }
    },
    uiWorkspace: { openSession(id) { opened = id } }
  }
  runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load(module) { module.factory(() => react).apply(host) } } },
    async fetch(path, options) {
      if (path.endsWith('/control?project=main')) sent = JSON.parse(options.body)
      return { ok: true, json: async () => state }
    }
  })
  panel()
  assert.equal(buttons.some(b => b.label === '打开关联对话'), false)
  buttons.find(b => b.className === 'ar-project').onClick()
  panel()
  const open = buttons.filter(b => b.label === '打开关联对话')
  const resume = buttons.filter(b => b.label === '继续执行')
  assert.equal(open.length, 2)
  assert.equal(resume.length, 1)
  open[0].onClick()
  assert.equal(opened, 'chat-0')
  open[1].onClick()
  assert.equal(opened, 'chat-1')
  assert.equal(sent, undefined)
  buttons.find(b => b.label === '执行历史').onClick()
  panel()
  assert.equal(buttons.filter(b => b.label === '打开关联对话').length, 1)
  buttons.find(b => b.label === '打开关联对话').onClick()
  assert.equal(opened, 'earlier')
  buttons.find(b => b.label === '子任务').onClick()
  panel()
  buttons.find(b => b.label === '继续执行').onClick()
  buttons.find(b => b.label === '‹ 返回大任务列表').onClick()
  panel()
  assert.ok(buttons.some(b => b.className === 'ar-project'))
  assert.deepEqual(sent, { action: 'continue', index: 1, sessionId: 'chat-1' })
})

test('right panel opens, changes memory directory, cancels and creates a project', async () => {
  const values = new Map(), elements = []
  let panel, index, posted
  const react = {
    useState(init) {
      const key = index++
      if (!values.has(key)) values.set(key, init)
      return [values.get(key), next => values.set(key, next)]
    },
    useCallback: fn => fn,
    useEffect(fn) { fn() },
    createElement(type, props, ...children) {
      if (typeof type === 'function') return type(props)
      const el = { type, props, children }
      elements.push(el)
      return el
    }
  }
  const host = {
    remoteAccess: { whenAccess(key, fn) { Array.from(fn()) } },
    slots: { inject(key, fn) { fn() }, register(slot, fn) { if (slot.name === 'main') panel = fn } }
  }
  runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load(module) { module.factory(() => react).apply(host) } } },
    AbortController, setTimeout() {}, clearTimeout() {},
    async fetch(url, opts) {
      if (opts.method === 'POST') posted = JSON.parse(opts.body)
      return Response.json(opts.method === 'POST' ? { id: 'project-1', name: '验证' } :
        url.includes('setup') ? [{ id: 'default', name: '当前工作区' }] : [])
    }
  })
  function render() { index = 0; elements.length = 0; panel({}) }
  const button = label => elements.find(el => el.type === 'button' && el.children[0] === label).props
  const change = (el, value) => el.props.onChange({ target: { value } })
  render()
  button('＋ 新建科研任务').onClick()
  render()
  assert.ok(button('创建').disabled)
  button('放弃').onClick()
  render()
  assert.equal(elements.some(el => el.type === 'form'), false)
  button('＋ 新建科研任务').onClick()
  render()
  await new Promise(resolve => setImmediate(resolve))
  render()
  change(elements.find(el => el.type === 'input' && el.props.required), '验证')
  change(elements.find(el => el.type === 'textarea'), '实验目标')
  change(elements.filter(el => el.type === 'textarea')[1], '统一要求')
  change(elements.filter(el => el.type === 'select')[1], 'satrans')
  render()
  assert.equal(elements.filter(el => el.type === 'select').length, 2)
  assert.equal(button('创建').disabled, false)
  await elements.find(el => el.type === 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(posted.source, 'lab')
  assert.equal(posted.memory, 'satrans')
  assert.equal(posted.goal, '实验目标')
  assert.equal(posted.content, '统一要求')
  assert.equal(values.get(0).id, 'project-1')
})

test('research card starts and pauses the selected project without opening its detail', async () => {
  let panel, index, paused = true, chainActive = false, fail = false
  const values = new Map(), elements = [], calls = []
  const react = {
    useState(init) {
      const key = index++
      if (!values.has(key)) values.set(key, init)
      return [values.get(key), next => values.set(key, next)]
    },
    useEffect(fn) { fn() },
    createElement(type, props, ...children) {
      if (typeof type === 'function') return type(props)
      const el = { type, props, children }
      elements.push(el)
      return el
    }
  }
  const host = {
    remoteAccess: { whenAccess(key, fn) { Array.from(fn()) } },
    slots: { inject(key, fn) { fn() }, register(slot, fn) { if (slot.name === 'main') panel = fn } }
  }
  runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load(module) { module.factory(() => react).apply(host) } } },
    setTimeout() {}, clearTimeout() {},
    async fetch(path, opts) {
      if (opts.method === 'POST') {
        assert.equal(path,'/api/auto-round/control?project=lab-2')
        const { action } = JSON.parse(opts.body)
        calls.push(action)
        if (fail) return Response.json({error:'另一个任务执行中'},{status:409})
        paused = action === 'pause'
        chainActive = true
        return Response.json({ok:true})
      }
      return Response.json([{id:'lab-2',name:'脑机',lab:{total:1},ideas:2,paused,chainActive}])
    }
  })
  async function render() {
    for (let i=0;i<2;i++) {
      index=0; elements.length=0; panel({})
      await new Promise(resolve=>setImmediate(resolve))
    }
    assert.equal(values.get(0), null)
    return elements.find(el=>el.props?.className?.startsWith('ar-projectToggle'))
  }
  let button = await render()
  assert.equal(button.props.className,'ar-projectToggle start')
  assert.equal(button.children[1],'启动')
  await button.props.onClick()
  button=await render()
  assert.equal(button.props.className,'ar-projectToggle pause')
  assert.equal(button.children[1],'暂停')
  await button.props.onClick()
  button=await render()
  assert.equal(button.props.title,'恢复自动接续')
  assert.ok(elements.some(el=>el.children[0]==='本轮结束后暂停'))
  fail=true
  await button.props.onClick()
  button=await render()
  assert.equal(button.children[1],'启动')
  assert.ok(elements.some(el=>el.children[0]==='另一个任务执行中'))
  assert.deepEqual(calls,['resume','pause','resume'])
})
