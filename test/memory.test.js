import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recall, scoreFor } from '../memory.js'
import { database, sqlStorage, syncMemory } from '../sqlite.js'
import { parseIdeas } from '../index.js'

async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'research-memory-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'research.sqlite')
  const store=sqlStorage(file,async()=>undefined,async()=>{},assert.fail)
  const runs=[{runId:'abc',ideaId:'62',phase:'experiment',title:'通道相对功率',summary:'未达到门槛，参见 #49',
    knowledge:[{kind:'finding',title:'相对功率',body:'仅九人',evidence:'scores.json'}],
    metrics:{graz_t_run5:true,single_accuracy:.706,passed:false}}]
  await store.write(join(dir,'a.json'),{sessions:{queue:{lab:{id:'A',results:runs}}}})
  syncMemory(file,'A',{'FINDINGS.md':'## 甲课题\n归一化细节'},parseIdeas)
  syncMemory(file,'B',{'FINDINGS.md':'## 乙课题\n未共享的另一份结果'},parseIdeas)
  return file
}

test('scoped vectors, exact references, negative evidence and removal of outdated text',async t=>{
  const file=await setup(t)
  let key
  const a=await recall(file,'A',{query:'振幅差异'},async input=>{
    key=input.key
    assert(!input.docs.some(d=>d.text.includes('乙课题')))
    return {hits:input.docs.map(d=>d.id),count:input.docs.length}
  })
  assert.equal(a.mode,'hybrid')
  assert.equal(a.counts.experiment,1)
  assert.equal(a.counts.negative,1)
  assert.equal(a.counts.finding,2)
  assert(a.hits.some(c=>c.origin.includes('scores.json')))
  const exact=await recall(file,'A',{query:'#49'})
  assert.deepEqual(exact.hits.map(x=>x.run),['abc'])
  const failure=await recall(file,'A',{kind:'negative',query:'通道',lexical:true})
  assert.equal(failure.hits[0].idea,'62')
  const b=await recall(file,'B',{query:'未共享'},async input=>{
    assert.notEqual(input.key,key)
    assert(!input.docs.some(d=>d.text.includes('甲课题')))
    return {hits:[],count:input.docs.length}
  })
  assert.equal(b.hits[0].title,'乙课题')
  syncMemory(file,'A',{'FINDINGS.md':'## 修正\n已纠正'},parseIdeas)
  assert.equal((await recall(file,'A',{query:'归一化',lexical:true})).total,0)
  const result=await recall(file,'A',{query:'已纠正'},async()=>{throw Error('unavailable')})
  assert.equal(result.mode,'lexical')
  assert.match(result.warning,/全文/)
  assert.equal(result.hits[0].title,'修正')
  database(file,db=>{
    assert.equal(db.prepare('SELECT single FROM memory_scores WHERE lab=?').get('A').single,.706)
    assert.equal(db.prepare('SELECT count(*) n FROM memory_fts WHERE lab=?').get('A').n,3)
  })
})

test('new protocol scores do not leak auxiliary, control or external measurements into the trend',()=>{
  const sam=scoreFor({ideaId:'52',metrics:{hier_mean_acc:.699,sam_mean_acc:.616,sam_ens_mean_acc:.648}},true)
  assert.equal(sam.single,.616)
  assert.equal(sam.ensemble,.648)
  const mech=scoreFor({ideaId:'64',metrics:{interaction_pp:.42}},true)
  assert.equal(mech.single,null)
  assert.equal(mech.endpoint,'interaction_pp')
  assert.equal(scoreFor({ideaId:'62',metrics:{accuracy:.85}},false).single,null)
  assert.equal(scoreFor({ideaId:'78',metrics:{accuracy:.85}},true).single,null)
  assert.equal(scoreFor({ideaId:'78',metrics:{graz_t_run5:true,single_accuracy:.71}},false).single,.71)
})
