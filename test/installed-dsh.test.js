import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import React from 'react'
import { apply } from '../index.js'

const profiles = process.env.DSH_TEST_PROFILES || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles')
const options = { skip: !process.env.DSH_TEST_PROFILES && !existsSync(join(profiles,'node_modules','@deepseek-ai','dsh-session'))
  ? 'Set DSH_TEST_PROFILES to a DSH profiles directory with installed packages' : false }
const host = createRequire(join(profiles,'package.json'))
const load = name => import(pathToFileURL(host.resolve('@deepseek-ai/'+name)).href)

test('installed DSH SlotCore accepts both slots without remoteAccess and resolves all client modules', options, async () => {
  const { SlotCore, resolveSlotLabel } = await load('dsh-client-ui-slots')
  const manifest = JSON.parse(await readFile(new URL('../package.json',import.meta.url)))
  for (const name of manifest.dsh.client.inject) {
    const provider = JSON.parse(await readFile(join(profiles,'node_modules',name,'package.json')))
    assert.ok(provider.dsh.client, name)
  }
  const core = new SlotCore()
  const dispose = core.register({name:'root',children:{
    main:{kind:'keyed',scope:'root'}, 'sidebar.panellist':{kind:'list',scope:'root'}
  }},()=>{})
  const cleanups=[]
  const ctx = { slots:{
    inject(key,fn) { cleanups.push(fn()) },
    register:core.register.bind(core)
  }}
  runInNewContext(await readFile(new URL('../client.js',import.meta.url),'utf8'),{
    window:{__ModuleLoader__:{load(module) { module.factory(()=>React).apply(ctx) }}}
  })
  const [main] = core.entries('main')
  const [row] = core.entries('sidebar.panellist')
  assert.equal(main.options.key,'auto-round')
  assert.equal(row.options.id,main.options.key)
  assert.equal(resolveSlotLabel(row.options.label),'自动轮次')
  assert.equal(typeof main.inject().onOpenSession,'function')
  for (const cleanup of cleanups.reverse()) cleanup()
  assert.equal(core.entries('main').length,0)
  dispose()
})

test('installed Cordis and SessionStore deliver user/message and turn/end to the runner',options,async t=>{
  const {Context}=await load('cordis')
  const {SessionStore}=await load('dsh-session')
  const ctx=new Context()
  const store=new SessionStore(ctx)
  const dir=await mkdtemp(join(tmpdir(),'dsh-events-'))
  const queuePath=join(dir,'queue.json')
  await writeFile(queuePath,JSON.stringify(['only task']))
  const routes={}
  let session, shutdown
  const controller={
    async create({sessionId}) { session=store.create(sessionId) },
    async resolveAgent(id) { return {agent:{id,session,status:'idle',whenIdle:async()=>{},
      followup(message) { session.append('user/message',message,{surfaceOp:'append'}) }
    }}}
  }
  apply({
    get:key=>key==='sessionController'?controller:undefined,
    sessions:{ flush:async()=>true },
    on:(key,fn)=>ctx.on(key,fn),
    logger:{info(){},warn(){}},
    effect(fn) { shutdown=fn().next().value },
    inject(keys,bind) {
      if(keys[0]==='connection') bind({connection:{fetch:{register(route){
        routes[route.path.split('/').pop()]=route.fetch
      }}}})
    }
  },{queuePath})
  t.after(async()=>{ await shutdown(); await rm(dir,{recursive:true,force:true}) })
  const response=await routes.control(new Request('http://localhost/control',{method:'POST',body:'{"action":"resume"}'}))
  assert.equal(response.status,200)
  assert.equal(session.surface.nodes.length,1)
  session.append('turn/end',{turn:1,reason:{kind:'completed'}})
  await t.waitFor(async()=>assert.equal((await (await routes.state()).json()).counts.done,1))
})
