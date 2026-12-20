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
    slots: { entriesOfSlot:context.entriesOfSlot, inject(key, fn) { fn() }, register(slot, component) {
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
  await ui.click('取消')
  assert.equal(ui.all('form').length,0)
  await ui.click('＋ 新建科研任务')
  const change=(el,value)=>act(()=>el.props.onChange({target:{value}}))
  change(ui.all('input').find(el=>el.props.required),'验证')
  change(ui.all('textarea')[0],'实验目标')
  change(ui.all('textarea')[1],'统一要求')
  assert.equal(ui.all('select').length,0)
  await ui.openPicker('新建独立目录')
  await ui.pickOption('satrans/')
  await ui.openPicker('工作区写入')
  await ui.pickOption('完全访问')
  assert.equal(ui.buttons('创建')[0].props.disabled,false)
  await act(async()=>ui.all('form')[0].props.onSubmit({preventDefault(){}}))
  assert.deepEqual(posted,{source:'lab',name:'验证',goal:'实验目标',content:'统一要求',memory:'satrans',workspace:'first',permission:'danger-full-access'})
  assert.equal(ui.buttons('‹ 返回大任务列表').length,1)
})

test('create and edit reuse the model slot with task-local model, effort and team values',async t=>{
  const choice={provider:'local',model:'B',reasoningEffort:'high'}
  for(const edit of [false,true]){
    let posted, menu, team
    const lab={goal:'goal',prompt:'prompt',memory:'.',ideas:[],results:[],modelSelection:choice,teamEnabled:true}
    const ui=await render(t,async(url,opts)=>{
      if(opts.method==='POST'){posted=JSON.parse(opts.body);return Response.json(project)}
      return Response.json(url.includes('setup')?[{id:'default',name:'workspace'}]:url.endsWith('/projects')?[project]:{...state,lab})
    },{
      remote:{get models(){throw new Error('cannot get property "remote.models" without inject')}},
      inject(keys,bind){
        assert.ok(keys.includes('remote.models'))
        bind({effect:fn=>fn(),remote:{models:{catalog:async()=>({ok:true,value:{default:{provider:'local',model:'A'},groups:[]}})}}})
      },
      locale:{bind:()=>key=>key},
      entriesOfSlot:key=>[{options:{key:'agent-team',id:'agent-team'},component:key.endsWith('.model')
        ? props=>{menu=props;return props.renderSlot('conversation.input.model.pane',{})}
        : props=>{team=props;return null}}]
    })
    if(edit){
      await ui.enter()
      await ui.click('任务设置')
      await ui.click('编辑科研设置')
      assert.deepEqual(menu.directory.getSnapshot().current,choice)
    }else{
      await ui.click('＋ 新建科研任务')
      assert.equal(menu.directory.getSnapshot().current.model,'A')
      act(()=>ui.all('input').find(el=>el.props.required).props.onChange({target:{value:'task'}}))
      act(()=>ui.all('textarea')[0].props.onChange({target:{value:'goal'}}))
      await act(async()=>menu.select(choice))
    }
    assert.equal(team.useProjection('agentTeam').enabled,edit)
    await act(async()=>team.selectTeamMode(!edit))
    await act(async()=>ui.all('form')[0].props.onSubmit({preventDefault(){}}))
    assert.deepEqual(posted.modelSelection,choice)
    assert.equal(posted.teamEnabled,!edit)
  }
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

test('blocked lab shows the failure title and no false recheck action',async t=>{
  const blocked='训练在第一个作业中断'
  const lab={goal:'test',prompt:'initial',memory:'.',ideas:[],results:[],blocked,recheckId:'message-1'}
  const snapshot={...state,paused:true,problem:'训练失败',chainActive:false,lab,cursor:0,tasks:[{index:0,sessionId:'original',status:'stopped'}]}
  const ui=await render(t,async url=>Response.json(url.endsWith('/projects')?
    [{...project,lab:{...lab,recheck:true},paused:true,problem:'训练失败'}]:snapshot))
  assert.match(ui.text(),/实验受阻/)
  assert.match(ui.text(),/训练在第一个作业中断/)
  assert.equal(ui.buttons('启动')[0].props.className,'ar-projectToggle start')
  await ui.enter()
  assert.match(ui.text(),/本轮提交了 blocked/)
  assert.doesNotMatch(ui.text(),/重新验收/)
})

test('paused lab can edit while waiting and recheck without starting another session',async t=>{
  const actions=[]
  const lab={goal:'test',prompt:'initial',memory:'.',ideas:[],results:[],waiting:true,recheckId:'message-1'}
  const snapshot={...state,chainActive:true,lab,cursor:0,tasks:[{index:0,sessionId:'original',status:'running'}]}
  const ui=await render(t,async(url,opts)=>{
    if(opts.method==='POST') actions.push(JSON.parse(opts.body))
    return Response.json(url.endsWith('/projects')?[project]:snapshot)
  })
  await ui.enter()
  assert.match(ui.text(),/等待训练完成/)
  await ui.click('任务设置')
  await ui.click('编辑科研设置')
  assert.match(ui.text(),/下一次投递生效/)
  assert.ok(ui.all('textarea').every(el=>el.props.readOnly))
  await ui.click('取消')
  await ui.click('重新验收')
  assert.deepEqual(actions,[{action:'recheck',messageId:'message-1'}])
})

test('overview groups accepted experiments by latest idea and primary decision', async t => {
  const ideas = ['done（修订 38a passed=true，晋级）','done（discard）','done（保留作交互研究候选）','done','done','pending','done（discard）']
    .map((status,id)=>({id:String(id),status,pending:id===5}))
  const results = [0,1,2,3,4,1].map((id,n)=>({
    runId:String(n),ideaId:String(id),phase:'experiment',title:'实验'+n,
    metrics:id===1?{passed:true}:id===3?{passed:false}:{},artifacts:[],summary:'参考 passed=true'
  }))
  results.push({phase:'review',runId:'review',metrics:{},artifacts:[],title:'复核'})
  const lab={goal:'test',memory:'.',ideas,results}
  const ui=await render(t,async url=>Response.json(url.endsWith('/projects')?[project]:{...state,lab}))
  await ui.enter()
  const cards=ui.all('div').find(el=>el.props.className==='ar-verdicts').children
  assert.deepEqual(cards.map(c=>c.findAllByType('summary')[0].children[1]),['有效灵感','无效灵感','未明确判定'])
  assert.deepEqual(cards.map(c=>c.findAllByType('article').map(a=>a.findByType('strong').children[0])),
    [['#2 · 实验2','#0 · 实验0'],['#1 · 实验5','#3 · 实验3'],['#4 · 实验4']])
})

test('knowledge search submits scoped queries, shows provenance and opens linked results',async t=>{
  const lab={id:'lab',goal:'研究',ideas:[],results:[]}
  const requests=[]
  const ui=await render(t,async(url,opts)=>{
    if(url.includes('/memory?project=main')){
      requests.push(JSON.parse(opts.body))
      return Response.json({mode:'hybrid',counts:{all:1},total:1,page:0,vectors:7,
        hits:[{id:'a',kind:'finding',title:'测试发现',body:'证据正文',origin:'FINDINGS.md · §8',refs:['62']}]})
    }
    return Response.json(url.endsWith('/projects')?[project]:url.includes('/library')?{}:{...state,lab})
  })
  await ui.enter()
  await ui.click('知识库')
  await act(async()=>ui.all('input')[0].props.onChange({target:{value:'通道'}}))
  await ui.click('检索')
  assert.equal(requests.at(-1).query,'通道')
  assert.match(ui.text(),/FINDINGS.md · §8/)
  await ui.click('#62')
  assert.equal(requests.at(-1).query,'#62')
  await ui.click('测试发现')
  assert.match(ui.text(),/科研详情/)
})

test('graph, directed sharing and review tabs open within the knowledge workspace',async t=>{
  const lab={id:'lab',goal:'研究',ideas:[],results:[]}
  const actions=[]
  const ui=await render(t,async(url,opts)=>{
    if(!url.includes('/memory?'))return Response.json(url.endsWith('/projects')?[project]:url.includes('/library')?{}:{...state,lab})
    const body=JSON.parse(opts.body)
    actions.push(body)
    switch(body.action){
      case 'graph':return Response.json({nodes:[{id:'1',title:'甲',refs:[],evidence:['f']},{id:'2',title:'乙',control:'1',refs:[],evidence:[]}],citations:{f:{id:'f',kind:'finding',title:'研究资料'}}})
      case 'peers':case 'grant':return Response.json({peers:[{id:'B',name:'其他实验室',outgoing:!!body.enabled}],pins:[]})
      case 'reviews':case 'recheck':return Response.json({reviews:[{idea:'7',run:'test',title:'配对核验',status:'match',checks:[{name:'改善人数',reported:1,computed:1,ok:true}],files:[],notes:[]}]})
      default:return Response.json({hits:[],total:0,counts:{}})
    }
  })
  await ui.enter()
  await ui.click('知识库')
  await ui.click('知识图谱')
  assert.match(ui.text(),/研究资料/)
  await act(async()=>ui.all('button').find(b=>b.props.title==='乙').props.onClick())
  assert.match(ui.text(),/主对照/)
  await ui.click('跨课题迁移')
  await ui.click('允许共享')
  assert.deepEqual(actions.at(-1),{action:'grant',peer:'B',enabled:true})
  await ui.click('停止共享')
  await ui.click('独立审查')
  await ui.click('重新复算全部')
  assert.equal(actions.at(-1).action,'recheck')
  assert.match(ui.text(),/配对核验/)
})

test('research workspace separates metrics, keeps pending work unaccepted and opens raw evidence',async t=>{
  const results=[
    {runId:'a',ideaId:'49',phase:'experiment',title:'分层解码',metrics:{hier_mean_acc:.69907,hier_ens_acc:.71991,delta_vs_idea38a_pp:1.003},artifacts:['results/file.csv'],summary:'分层摘要',sessionId:'s'},
    {runId:'b',ideaId:'48',phase:'experiment',title:'预警',metrics:{kept_mean_accuracy_pp:73.09},artifacts:[]}
  ]
  const lab={id:'lab',goal:'目标',results,activeIdeaId:'51',outcomes:[{run_id:'a',verdict:'good'},{run_id:'b',verdict:'good'}],
    ideas:['49','48','51'].map(id=>({id,title:'方向'+id,status:'done',done:true}))}
  const ui=await render(t,async(url,opts)=>{
    assert.notEqual(opts.method,'POST')
    return Response.json(url.endsWith('/projects')?[project]:url.includes('/library')?{docs:{'FINDINGS.md':'## 完整发现\n检验正文'}}:{...state,lab})
  })
  await ui.enter()
  assert.match(ui.text(),/69.91%/)
  assert.doesNotMatch(ui.text(),/results\/file.csv/)
  await ui.click('种子集成')
  assert.match(ui.text(),/71.99%/)
  assert.doesNotMatch(ui.text(),/73.09%/)
  await ui.click('灵感库')
  assert.match(ui.text(),/待验收/)
  await ui.click('实验中心')
  await act(async()=>ui.all('input')[0].props.onChange({target:{value:'#49'}}))
  assert.equal(ui.all('tbody')[0].findAllByType('tr').length,1)
  await act(async()=>ui.all('tbody')[0].findByType('tr').props.onClick())
  assert.match(ui.text(),/results\/file.csv/)
  await ui.click('关闭 ✕')
  await ui.click('科研发现')
  assert.match(ui.text(),/完整发现/)
  await ui.click('模型库')
  assert.match(ui.text(),/模型演化/)
  await ui.click('科研助手')
  await ui.click('瓶颈分析')
  assert.match(ui.text(),/外部确认/)
})

test('editing a lab preloads its name and refreshes the title after saving',async t=>{
  const lab={goal:'目标',prompt:'要求',memory:'.',ideas:[],results:[]}
  const ui=await render(t,async(url,opts)=>{
    if(opts.method==='POST'){
      lab.name=JSON.parse(opts.body).name
      return Response.json({ok:true,name:lab.name})
    }
    return Response.json(url.endsWith('/projects')?[project]:{...state,lab})
  })
  await ui.enter()
  await ui.click('任务设置')
  await ui.click('编辑科研设置')
  const field=ui.all('input').find(el=>el.props.required)
  assert.equal(field.props.value,project.name)
  act(()=>field.props.onChange({target:{value:'  新名称  '}}))
  await act(async()=>ui.all('form')[0].props.onSubmit({preventDefault(){}}))
  assert.equal(ui.all('h1')[0].children[0],'新名称')
})

test('task settings show, edit and preview each research template',async t=>{
  const lab={goal:'目标',prompt:'要求',memory:'.',ideas:[],results:[],effectivePrompt:'目标 / 要求',
    promptTemplates:{main:'{{goal}} / {{prompt}}',correction:'补正 {{reason}}',continuation:'续写原文'}}
  let posted
  const ui=await render(t,async(url,opts)=>{
    if(opts.method==='POST'){posted=JSON.parse(opts.body);return Response.json({ok:true})}
    return Response.json(url.endsWith('/projects')?[project]:{...state,lab})
  })
  await ui.enter()
  await ui.click('任务设置')
  for(const s of ['目标 / 要求','补正 {{reason}}','续写原文']) assert.ok(ui.text().includes(s))
  await ui.click('编辑科研设置')
  assert.equal(ui.all('textarea').length,5)
  assert.ok(ui.all('textarea').every(el=>!el.props.readOnly))
  act(()=>ui.all('textarea')[2].props.onChange({target:{value:'新约定 {{prompt}}'}}))
  assert.equal(ui.all('pre')[0].children[0],'新约定 要求')
  await act(async()=>ui.all('form')[0].props.onSubmit({preventDefault(){}}))
  assert.deepEqual(posted.promptTemplates,{...lab.promptTemplates,main:'新约定 {{prompt}}'})
})

test('INR lab renders its own dimension cards, progress chart and model design instead of EEG panels', async t => {
  const metricProfile = {
    kind: 'inr', label: 'INR 无损图像表示与压缩', source: 'llm', summary: '逐像素无损前提下降低字节与耗时。',
    primary: 'T_total_s',
    chart: { metric: 'T_total_s', title: '实验进展 · 端到端耗时', note: '按验收顺序排列，越低越好。' },
    dimensions: [
      { id: 'speed', title: '耗时与加速', hint: '端到端耗时与解码耗时' },
      { id: 'storage', title: '存储与体积', hint: '模型字节与总包字节分开统计' },
      { id: 'fidelity', title: '无损与逐位一致', hint: '零错与逐像素零差' },
    ],
    metrics: [
      { key: 'T_total_s', label: '端到端耗时', unit: 's', better: 'lower', dimension: 'speed', hint: '单图端到端中位耗时' },
      { key: 'model_bytes', label: '模型存储字节', unit: 'B', better: 'lower', dimension: 'storage' },
      { key: 'encoded_wrong', label: '编码错误数', unit: 'count', better: 'lower', dimension: 'fidelity' },
      { key: 'passed', label: '判据通过', unit: 'bool', better: 'higher', dimension: 'fidelity' },
    ],
    modelDesign: {
      title: '无损 INR 模型设计', summary: '权重编码后在独立进程逐像素还原。',
      stages: [{ name: '表示与训练', detail: '从头训练基座与候选结构' }, { name: '独立解码', detail: '只读模型逐像素还原' }],
      checkpoints: ['五项检查全过才可晋级'], caution: 'GPU 数值环境可能漂移',
    },
  }
  const lab = {
    id: 'lab', name: 'INR 无损图像表示与压缩', goal: '逐像素无损降低字节与耗时', memory: '.', ideas: [], metricProfile,
    results: [
      { runId: 'r1', ideaId: '1', phase: 'experiment', title: '基线', metrics: { T_total_s: 41.2, model_bytes: 524288, encoded_wrong: 0, passed: false }, artifacts: ['results/a.csv'], summary: '基线摘要' },
      { runId: 'r2', ideaId: '2', phase: 'experiment', title: '候选', metrics: { T_total_s: 38.4, model_bytes: 491520, encoded_wrong: 0, passed: true }, artifacts: [], summary: '候选摘要' },
    ],
    outcomes: [{ run_id: 'r1', verdict: 'bad' }, { run_id: 'r2', verdict: 'good' }],
  }
  let profilePosted = null
  const ui = await render(t, async (url, opts) => {
    if (opts?.method === 'POST') {
      assert.match(url, /\/api\/auto-round\/profile\?project=main$/)
      profilePosted = JSON.parse(opts.body)
      return Response.json({ ok: true, source: 'llm' })
    }
    return Response.json(url.endsWith('/projects') ? [project] : url.includes('/library') ? {} : { ...state, lab })
  })
  await ui.enter()
  const overview = ui.text()
  assert.match(overview, /耗时与加速/)
  assert.match(overview, /存储与体积/)
  assert.match(overview, /无损与逐位一致/)
  assert.match(overview, /无损 INR 模型设计/)
  assert.match(overview, /表示与训练/)
  assert.match(overview, /五项检查全过才可晋级/)
  assert.match(overview, /41\.2 s/)
  assert.match(overview, /38\.4 s/)
  assert.match(overview, /480 KB/)
  assert.match(overview, /实验进展 · 端到端耗时/)
  assert.doesNotMatch(overview, /Graz|改善人数|单模型最佳候选|种子集成|准确率/)
  await ui.click('实验中心')
  await act(async () => ui.all('tbody')[0].findAllByType('tr')[1].props.onClick())
  const detail = ui.text()
  assert.match(detail, /实验指标/)
  assert.match(detail, /耗时与加速/)
  assert.match(detail, /模型存储字节/)
  assert.match(detail, /results\/a\.csv/)
  assert.doesNotMatch(detail, /准确率/)
  await ui.click('关闭 ✕')
  await ui.click('模型库')
  const models = ui.text()
  assert.match(models, /指标口径说明/)
  assert.match(models, /越低越好/)
  assert.match(models, /模型记录/)
  await ui.click('任务设置')
  const settings = ui.text()
  assert.match(settings, /大模型识别 · INR 无损图像表示与压缩 · 4 项指标 \/ 3 个维度/)
  assert.match(settings, /重新识别展示指标/)
  await ui.click('重新识别展示指标')
  assert.deepEqual(profilePosted, {})
  assert.match(ui.text(), /已按当前任务重新识别指标/)
})
