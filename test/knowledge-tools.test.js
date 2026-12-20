import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp,rm,writeFile,readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { database,sqlStorage,syncMemory } from '../sqlite.js'
import { settings,graph,transferSearch,transfersForRound } from '../connections.js'
import { auditRuns,auditHistory,predictions } from '../audit.js'
import { parseIdeas } from '../index.js'
import { prepareRound } from '../research.js'

async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'knowledge-tools-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const file=join(root,'research.sqlite')
  const store=sqlStorage(file,async()=>undefined,async()=>{},assert.fail)
  const save=async(id,results=[])=>store.write(join(root,id+'.json'),{sessions:{queue:{lab:{id,name:'课题'+id,results}}}})
  await save('A',[{runId:'run1',phase:'experiment',ideaId:'38',title:'对比学习',summary:'对比损失',metrics:{passed:true}},
    {runId:'run2',phase:'experiment',ideaId:'49',title:'分层分类',summary:'与 #38a 配对研究',metrics:{passed:false},artifacts:['secret.csv']}])
  await save('B')
  await save('C')
  syncMemory(file,'A',{'FINDINGS.md':'## 发现 #49\n未共享的研究笔记'},parseIdeas)
  return {root,file,save}
}

test('directed grants, source-specific pinning, run snapshots and revocation',async t=>{
  const {file,root}=await setup(t)
  const search=lab=>transferSearch(file,lab,{peer:'A',query:'分层',lexical:true})
  await assert.rejects(search('B'),/授权/)
  const grant=enabled=>settings(file,'A',{action:'grant',peer:'B',enabled})
  grant(true)
  await assert.rejects(search('C'),/授权/)
  await assert.rejects(transferSearch(file,'A',{peer:'B',query:'分层'}),/授权/)
  const {hits}=await search('B')
  assert.equal(hits.length,1)
  const h=hits[0]
  assert.equal(h.kind,'negative')
  assert.doesNotMatch(JSON.stringify(h),/secret.csv|研究笔记/)
  const pin={action:'pin',peer:'A',run:h.run,digest:h.digest,enabled:true}
  assert.throws(()=>settings(file,'B',{...pin,digest:'tampered'}),/更新/)
  settings(file,'B',pin)
  assert.equal(transfersForRound(file,'B')[0].source,'A')
  assert.deepEqual(transfersForRound(file,'C'),[])
  const write=(path,data)=>writeFile(path,JSON.stringify(data))
  await prepareRound(root,{id:'B',memory:'.',results:[]},parseIdeas,write,null,async()=>[],file)
  const snapshot=JSON.parse(await readFile(join(root,'.dsh-research/B/RUN.json')))
  assert.equal(snapshot.transfers[0].run,'run2')
  assert.deepEqual(snapshot.pending,[])
  grant(false)
  assert.deepEqual(transfersForRound(file,'B'),[])
  grant(true)
  assert.deepEqual(transfersForRound(file,'B'),[])
  assert.equal(database(file,db=>db.prepare('SELECT count(*) n FROM experiments').get().n),2)
})

test('graph separates a known contrast, a mention, and a cited finding',async t=>{
  const {file}=await setup(t)
  const g=await graph(file,'A',true)
  const item=g.nodes.find(n=>n.id==='49')
  assert.equal(item.control,'38')
  assert.deepEqual(item.refs,['38'])
  assert.equal(g.citations[item.evidence[0]].kind,'finding')
  assert.equal((await graph(file,'B',false)).nodes.length,0)
})

test('dev scorer checks exact keys, probability vectors and paired improvement independently',async t=>{
  const {root,file}=await setup(t)
  const reference={split:'dev',y:Array.from({length:9},()=>Array(48).fill(1))}
  const header='split_id,subject,run,trial,seed_offset,p_left,p_right,p_feet,p_tongue\n'
  const rows=Array.from({length:1296},(_,i)=>'dev,A0'+(1+Math.floor(i/144))+',5,'+(i%48)+','+(Math.floor(i/48)%3)*1000+',1,0,0,0')
  const csv=header+rows.join('\n')
  assert.throws(()=>predictions(csv.replace(',5,',',6,'),reference),/划分/)
  assert.throws(()=>predictions(csv.replace(',1,0,0,0',',1,1,0,0'),reference),/概率/)
  assert.throws(()=>predictions(csv+'\n'+rows[0],reference),/重复/)
  assert.throws(()=>predictions(header+rows[0],reference),/覆盖/)
  await writeFile(join(root,'candidate.csv'),csv)
  await writeFile(join(root,'base.csv'),csv.replaceAll(',1,0,0,0\n',',0,1,0,0\n').replace(/,1,0,0,0$/,',0,1,0,0'))
  const r={phase:'experiment',runId:'run',ideaId:'90',audit:{predictions:'candidate.csv',control:'base.csv'},
    metrics:{graz_t_run5:true,single_accuracy:1,ensemble_accuracy:1,delta_pp:100,improved_subjects:9}}
  const run=async()=> (await auditRuns(root,[r],{reference}))[0]
  const first=await run()
  assert.equal(first.status,'match')
  assert.equal(first.checks.length,4)
  auditHistory(file,'A',[first])
  await writeFile(join(root,'candidate.csv'),csv+'\n')
  const second=await run()
  assert.equal(second.status,'match')
  assert.equal(auditHistory(file,'A',[second]).run.status,'conflict')
  assert.deepEqual(auditHistory(file,'B'),{})
  r.metrics.single_accuracy=.8
  assert.equal((await run()).status,'conflict')
})
