import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { create, act } from 'react-test-renderer'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const project = {id:'main', name:'脑机接口科研', counts:{done:1,total:3}, paused:true}
const state = {paused:true, sessionMode:'new', tasks:[], history:[]}

async function render(t, fetch, context = {}) {
  let tree, panel, props
  const host = {
    slots: { inject(key, fn) { fn() }, register(slot, component) {
      if (slot.name === 'main') { panel = component; props = slot.inject() }
    } },
    ...context
  }
  runInNewContext(source, {
    window:{__ModuleLoader__:{load(module) { module.factory(() => React).apply(host) }}},
    AbortController, setTimeout, clearTimeout, setInterval, clearInterval, fetch
  })
  await act(async () => { tree = create(React.createElement(panel, props)) })
  t.after(() => act(() => tree.unmount()))
  const all = type => tree.root.findAllByType(type)
  const buttons = text => all('button').filter(el => el.children.includes(text))
  const click = (text,index=0) => act(async () => {
    const el = buttons(text)[index]
    assert.ok(el, text)
    assert.ok(!el.props.disabled, text)
    await el.props.onClick()
  })
  const enter = () => act(async () => tree.root.findByProps({className:'ar-project'}).props.onClick())
  // Text of a host element, flattened through its props.children tree.
  const flat = node => {
    const out = []
    const walk = child => {
      if (child === null || child === undefined || typeof child === 'boolean') return
      if (typeof child === 'string' || typeof child === 'number') { out.push(String(child)); return }
      if (Array.isArray(child)) { child.forEach(walk); return }
      if (child.props) walk(child.props.children)
    }
    walk(node.props.children)
    return out.join(' ')
  }
  const openPicker = label => act(async () => {
    const el = tree.root.findAllByType('button')
      .find(node => node.props['aria-haspopup']==='listbox' && flat(node).includes(label))
    assert.ok(el, label)
    await el.props.onClick()
  })
  const pickOption = label => act(async () => {
    const el = tree.root.findAllByType('button')
      .find(node => node.props.role==='option' && flat(node).includes(label))
    assert.ok(el, label)
    await el.props.onClick()
  })
  return { all, buttons, click, enter, openPicker, pickOption, text: () => JSON.stringify(tree.toJSON()) }
}

test('open, continue and history use the selected session and respect catalog readiness', async t => {
  const tasks = ['done','stopped','pending'].map((status,index) => ({
    index,status,sessionId:index<2?'chat-'+index:null,prompt:'test'
  }))
  const history = [{index:0,sessionId:'earlier',status:'done',title:'之前的投递',prompt:'当时的内容'}]
  const sessions = {phase:'pending',ids:[],byId:{}}
  const workspaces = {phase:'ready',archivedSessionIds:['chat-0']}
  const opened = [], sent = []
  const ui = await render(t, async (url,opts) => {
    if (url.endsWith('/control?project=main')) sent.push(JSON.parse(opts.body))
    return Response.json(url.endsWith('/projects') ? [project] : {...state,tasks,history})
  }, {
    sessions:{list:{getSnapshot:()=>sessions}},workspaces:{list:{getSnapshot:()=>workspaces}},
    uiWorkspace:{openSession:id=>opened.push(id)}
  })
  const open = i=>ui.click('打开关联对话',i)
  assert.equal(ui.buttons('打开关联对话').length,0)
  await ui.enter()
  assert.equal(ui.buttons('打开关联对话').length,2)
  assert.equal(ui.buttons('继续执行').length,1)
  await open(0)
  assert.match(ui.text(),/正在同步/)
  sessions.phase='ready'
  await open(0)
  assert.match(ui.text(),/已归档/)
  workspaces.archivedSessionIds=[]
  await open(0)
  assert.match(ui.text(),/找不到关联对话/)
  assert.deepEqual(opened,[])
  sessions.ids=['chat-0','chat-1','earlier']
  await open(0)
  await open(1)
  await ui.click('执行历史')
  assert.equal(ui.buttons('打开关联对话').length,1)
  await open(0)
  assert.deepEqual(opened,['chat-0','chat-1','earlier'])
  assert.deepEqual(sent,[])
  await ui.click('子任务')
  await ui.click('继续执行')
  await ui.click('‹ 返回大任务列表')
  assert.equal(ui.buttons('＋ 新建科研任务').length,1)
  assert.deepEqual(sent,[{action:'continue',index:1,sessionId:'chat-1'}])
})

test('state errors retain server detail with a non-JSON fallback', async t => {
  for (const body of [Response.json({error:'清单编号重复'},{status:400}),new Response('offline',{status:503})]) {
    const ui=await render(t,async url=>url.endsWith('/projects')?Response.json([project]):body)
    await ui.enter()
    assert.match(ui.text(),body.status===400?/清单编号重复/:/HTTP 503/)
  }
})

test('right panel opens, cancels and posts the selected workspace and memory', async t => {
  let posted
  const ui = await render(t,async (url,opts) => {
    if (opts.method==='POST') {
      posted=JSON.parse(opts.body)
      return Response.json({id:'project-1',name:'验证'})
    }
    return Response.json(url.includes('setup')?[{id:'first',name:'当前工作区'}]:url.includes('state')?state:[])
  })
  await ui.click('＋ 新建科研任务')
  assert.ok(ui.buttons('创建')[0].props.disabled)
  assert.equal(ui.all('div').find(el=>el.props.inert!==undefined).props.inert,'')
  await ui.click('放弃')
  assert.equal(ui.all('form').length,0)
  await ui.click('＋ 新建科研任务')
  const change=(el,value)=>act(()=>el.props.onChange({target:{value}}))
  change(ui.all('input').find(el=>el.props.required),'验证')
  change(ui.all('textarea')[0],'实验目标')
  change(ui.all('textarea')[1],'统一要求')
  assert.equal(ui.all('select').length,0)
  await ui.openPicker('新建独立目录')
  await ui.pickOption('satrans/')
  assert.equal(ui.buttons('创建')[0].props.disabled,false)
  await act(async()=>ui.all('form')[0].props.onSubmit({preventDefault(){}}))
  assert.deepEqual(posted,{source:'lab',name:'验证',goal:'实验目标',content:'统一要求',memory:'satrans',workspace:'first'})
  assert.equal(ui.buttons('‹ 返回大任务列表').length,1)
})

test('project card controls stay on the list and show failed requests',async t=>{
  const p={...project,id:'lab-2',lab:{total:1},ideas:2}
  const calls=[]
  const ui=await render(t,async(url,opts)=>{
    if(opts.method!=='POST') return Response.json([p])
    assert.equal(url,'/api/auto-round/control?project=lab-2')
    calls.push(JSON.parse(opts.body).action)
    if(calls.length===3)return Response.json({error:'另一个任务执行中'},{status:409})
    p.paused=!p.paused
    p.chainActive=true
    return Response.json({ok:true})
  })
  assert.equal(ui.buttons('启动')[0].props.className,'ar-projectToggle start')
  await ui.click('启动')
  assert.equal(ui.buttons('暂停')[0].props.className,'ar-projectToggle pause')
  await ui.click('暂停')
  assert.equal(ui.buttons('启动')[0].props.title,'恢复自动接续')
  assert.match(ui.text(),/本轮结束后暂停/)
  await ui.click('启动')
  assert.match(ui.text(),/另一个任务执行中/)
  assert.deepEqual(calls,['resume','pause','resume'])
})
