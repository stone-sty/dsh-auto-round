import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { database } from './sqlite.js'

const hash = s => createHash('sha256').update(s).digest('hex')
const idFor = s => hash(s).slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5')
const terms = text => [...new Set((text.toLowerCase().match(/#[0-9]+[a-z]?|[a-z0-9_]+|\p{Script=Han}+/gu)||[])
  .flatMap(w=>/^\p{Script=Han}/u.test(w) && w.length>1 ? Array.from({length:w.length-1},(_,i)=>w.slice(i,i+2)) : [w]))]
const categories = new Set(['experiment','negative','idea','finding','method','paper','review','protocol'])
// Query expansion only. Never transfer scores or decisions between related methods.
function concepts(q) {
  return [
    [/振幅差异|幅度差异|相对功率|能量分布|通道功率/,['相对功率','功率分布','振幅差异']],
    [/对比损失|对比学习|supcon/i,['SupCon','对比学习','对比损失']],
    [/层次分类|分层分类|分层解码/,['分层解码','层次分类','分层分类']],
    [/跨种子|种子集成|多种子融合/,['种子集成','跨种子','种子融合']],
    [/归一化|标准化方式/,['归一化','标准化方式']]
  ].filter(([pattern])=>pattern.test(q)).map(([,words])=>words)
}
const sources = {'FINDINGS.md':'finding','EXPERIMENT_PROTOCOL.md':'protocol',
  'BEST_MODEL.md':'method','RESEARCH_SUMMARY.md':'review','EXPERIMENT_LOG.md':'method'}

const schema = 'CREATE TABLE IF NOT EXISTS memory_cards('+
  'lab TEXT,id TEXT,kind TEXT,title TEXT,body TEXT,origin TEXT,run TEXT,idea TEXT,digest TEXT,PRIMARY KEY(lab,id));'+
  'CREATE TABLE IF NOT EXISTS memory_links(lab TEXT,id TEXT,idea TEXT,relation TEXT,PRIMARY KEY(lab,id,idea,relation));'+
  'CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(lab UNINDEXED,id UNINDEXED,title,body);'+
  'CREATE TABLE IF NOT EXISTS memory_scores(lab TEXT,run TEXT,idea TEXT,protocol TEXT,single REAL,ensemble REAL,delta_pp REAL,improved INTEGER,endpoint TEXT,PRIMARY KEY(lab,run));'

// These aliases describe the historical Graz T experiments only. Never guess the split of a new score.
const legacy={
  31:['topo4_accuracy'],32:['ea_dev_accuracy','ea_vs_none_delta_pp'],
  33:['aux_dev_accuracy','aux_vs_topo4_delta_pp','aux_vs_topo4_improved_subjects'],
  34:['ea_topo_dev_accuracy','ea_topo_vs_topo4_delta_pp','ea_topo_improved_subjects'],
  35:['accuracy','delta_pp_vs_idea34'],36:['accuracy','delta_pp_vs_idea34'],
  38:['supcon48a_dev_accuracy','supcon48a_vs_ea_topo4_delta_pp','supcon48a_improved_subjects'],
  39:['','delta_vs_idea34_pp'],40:['','delta_pp_vs_idea34'],
  41:['supcon80_dev_accuracy','supcon80_vs_idea38a_delta_pp','supcon80_improved_subjects'],
  42:['accuracy','delta_pp_vs_38a'],43:['accuracy','delta_pp_vs_38a'],44:['accuracy'],
  45:['',undefined,undefined,'accuracy'],46:['',undefined,undefined,'accuracy'],
  49:['hier_mean_acc','delta_vs_idea38a_pp',undefined,'hier_ens_acc'],
  50:['crossp_mean_acc','delta_vs_idea38a_pp',undefined,'crossp_ens_acc'],
  51:['real_mean_acc','real_vs_supcon48a_delta_pp','real_vs_supcon48a_improved_subjects','real_ens_mean_acc'],
  52:['sam_mean_acc',undefined,undefined,'sam_ens_mean_acc'],
  53:['accuracy',undefined,undefined,'ensemble_mean_acc'],
  54:['accuracy','delta_vs_hier_pp','improved_subjects_vs_hier','ensemble_mean_acc_real']
}
export function scoreFor(r,eeg) {
  const m=r.metrics||{}, id=String(r.ideaId)
  const spec=eeg && (legacy[id] || (/^(55|56|57|58|59|60|61|62|63)$/.test(id) &&
    ['accuracy',undefined,undefined,m.ens_accuracy!=null?'ens_accuracy':'ensemble_accuracy']))
  const explicit=m.graz_t_run5===true
  const [a,d='delta_pp',i='improved_subjects',e]=explicit?['single_accuracy',undefined,undefined,'ensemble_accuracy']:spec||[]
  const acc=v=>Number.isFinite(v)&&v>=0&&v<=1?v:null
  const delta=!explicit&&spec&&id==='46'&&Number.isFinite(m.frozen_control_accuracy)?
    (m.accuracy-m.frozen_control_accuracy)*100:m[d]
  return {protocol:explicit||spec?'Graz T run5':null,single:acc(m[a]),ensemble:acc(m[e]),
    improved:Number.isInteger(m[i])?m[i]:null,delta:Number.isFinite(delta)?delta:null,
    endpoint:a||e||(m.interaction_pp!=null?'interaction_pp':null)}
}

function refresh(db,lab) {
  db.exec(schema)
  const cards=new Map()
  function add(kind,key,title,body,origin,run=null,idea=null) {
    if(!body?.trim()) return
    const id=idFor(kind+':'+key)
    title=title.replace(/^#+\s+/,'').trim().slice(0,180)
    cards.set(id,{id,kind,title,body:body.trim(),origin,run,idea,
      digest:hash(JSON.stringify([kind,title,body,origin,run,idea]))})
  }
  const runs=db.prepare('SELECT e.data,o.verdict FROM experiments e JOIN labs l ON l.source=e.source LEFT JOIN idea_outcomes o ON o.lab=l.id AND o.run_id=e.run_id WHERE l.id=? ORDER BY e.position DESC').all(lab)
    .map(x=>({...JSON.parse(x.data),verdict:x.verdict}))
  const eeg=runs.some(r=>r.metrics?.supcon48a_dev_accuracy!=null||r.metrics?.hier_mean_acc!=null||r.metrics?.ea_topo_dev_accuracy!=null)
  const priorScores=new Map(db.prepare('SELECT * FROM memory_scores WHERE lab=?').all(lab).map(s=>[s.run,Object.values(s)]))
  const save=db.prepare('INSERT OR REPLACE INTO memory_scores VALUES(?,?,?,?,?,?,?,?,?)')
  for(const r of runs) {
    const id=String(r.ideaId), s=scoreFor(r,eeg)
    const values=[lab,r.runId,id,s.protocol,s.single,s.ensemble,s.delta,s.improved,s.endpoint]
    if(!priorScores.get(r.runId)?.every((v,i)=>v===values[i])) save.run(...values)
    priorScores.delete(r.runId)
    const origin='实验 #'+id+' · '+r.runId.slice(0,8)
    const title=(r.title||'实验记录').replace(/^#\d+\s*/,'')
    add(r.verdict==='bad'?'negative':'experiment',r.runId,'#'+id+' '+title,r.summary||title,origin,r.runId,id)
    for(const [i,note] of (Array.isArray(r.knowledge)?r.knowledge:[]).entries()){
      if(!note?.title||!note.body||!['method','finding'].includes(note.kind)) continue
      add(note.kind,r.runId+':'+i,'#'+id+' '+note.title,note.body,origin+' · '+note.evidence,null,id)
    }
  }
  for(const id of priorScores.keys()) db.prepare('DELETE FROM memory_scores WHERE lab=? AND run=?').run(lab,id)
  for(const r of db.prepare('SELECT * FROM ideas WHERE lab=? ORDER BY CAST(id AS INTEGER) DESC').all(lab))
    add('idea',r.id,'#'+r.id+' '+r.title,r.detail||r.title,'BACKLOG.md · #'+r.id,null,r.id)
  for(const s of db.prepare('SELECT * FROM sections WHERE lab=? AND name<>? ORDER BY position DESC').all(lab,'BACKLOG.md')){
    const kind=sources[s.name]
    if(!kind) continue
    const origin=s.name+' · §'+(s.position+1)
    const body=s.body.slice(s.heading.length).trim()
    add(kind,origin,s.heading||s.name,body,origin)
    for(const match of body.matchAll(/https?:\/\/[a-z0-9./_?&=%:+~-]+/gi)){
      const url=match[0].replace(/[.,]+$/,'')
      if(!cards.has(idFor('paper:'+url))){
        const label=body.slice(0,match.index).split(/[；。\n]/).at(-1).replace(/[*（(，、\s]+$/,'').trim()
        add('paper',url,label.slice(-90)||url,body.slice(Math.max(0,match.index-180),match.index+url.length+140),origin+' · '+url)
      }
    }
  }
  const prior=new Map(db.prepare('SELECT id,digest FROM memory_cards WHERE lab=?').all(lab).map(c=>[c.id,c.digest]))
  const put=db.prepare('INSERT OR REPLACE INTO memory_cards VALUES(?,?,?,?,?,?,?,?,?)')
  const index=db.prepare('INSERT INTO memory_fts VALUES(?,?,?,?)')
  const link=db.prepare('INSERT OR IGNORE INTO memory_links VALUES(?,?,?,?)')
  const clear=id=>{
    db.prepare('DELETE FROM memory_fts WHERE lab=? AND id=?').run(lab,id)
    db.prepare('DELETE FROM memory_links WHERE lab=? AND id=?').run(lab,id)
  }
  for(const id of prior.keys()) if(!cards.has(id)){
    clear(id)
    db.prepare('DELETE FROM memory_cards WHERE lab=? AND id=?').run(lab,id)
  }
  for(const c of cards.values()){
    if(prior.get(c.id)===c.digest) continue
    if(prior.has(c.id)) clear(c.id)
    put.run(lab,c.id,c.kind,c.title,c.body,c.origin,c.run,c.idea,c.digest)
    index.run(lab,c.id,terms(c.title).join(' '),terms(c.body).join(' '))
    if(c.idea) link.run(lab,c.id,c.idea,'subject')
    for(const m of (c.title+' '+c.body).matchAll(/#(\d+[a-z]?)/gi)){
      const ref=m[1].toLowerCase()
      if(ref!==c.idea) link.run(lab,c.id,ref,'mentions')
    }
  }
  return [...cards.values()]
}

const home=join(homedir(),'.dsh','research-memory-v1')
const python=join(home,'env',process.platform==='win32'?'Scripts/python.exe':'bin/python')
const worker=fileURLToPath(new URL('./vectors.py',import.meta.url))
const queues=new Map()
function vectors(input) {
  if(!existsSync(python)||!existsSync(worker)) return Promise.reject(Error('未安装本地向量服务'))
  // Qdrant local uses an exclusive folder lock. Serialize only within this lab.
  const work=(queues.get(input.key)??Promise.resolve()).then(()=>new Promise((resolve,reject)=>{
    const child=spawn(python,['-I',worker],{windowsHide:true,cwd:home,timeout:120000})
    let result='',error=''
    child.on('error',reject)
    child.stdout.on('data',s=>{result+=s})
    child.stderr.on('data',s=>{error=(error+s).slice(-600)})
    child.stdin.on('error',reject)
    child.on('close',code=>{
      if(code!==0) return reject(Error(error||'向量索引超时'))
      try{resolve(JSON.parse(result))}catch(e){reject(e)}
    })
    child.stdin.end(JSON.stringify(input))
  }))
  const tail=work.catch(()=>{})
  queues.set(input.key,tail)
  tail.then(()=>{if(queues.get(input.key)===tail) queues.delete(input.key)})
  return work
}

export async function recall(file,lab,options={},engine=vectors){
  const query=String(options.query??'').trim().slice(0,280)
  const aliases=concepts(query)
  const expanded=[...aliases.flat(),query].join(' ')
  const ref=query.match(/^#?(\d+[a-z]?)$/i)?.[1]?.toLowerCase()
  const kind=categories.has(options.kind)?options.kind:''
  const matches=c=>!kind||(kind==='experiment'?!!c.run:c.kind===kind)
  const {cards,lex,links,counts}=database(file,db=>{
    const cards=refresh(db,lab), counts={all:cards.length,experiment:0}
    for(const c of cards){
      if(c.run) counts.experiment++
      if(c.kind!=='experiment') counts[c.kind]=(counts[c.kind]||0)+1
    }
    const expr=terms(expanded).slice(0,60).map(t=>'"'+t.replace('#','')+'"').filter(t=>t!=='""').join(' OR ')
    const lex=expr?db.prepare('SELECT id FROM memory_fts WHERE lab=? AND memory_fts MATCH ? ORDER BY bm25(memory_fts,0,0,5,1)').all(lab,expr).map(x=>x.id):[]
    const links=db.prepare('SELECT id,idea FROM memory_links WHERE lab=? AND relation=?').all(lab,'mentions')
    return {cards,lex,links,counts}
  },true)
  const keep=cards.filter(matches), byId=new Map(keep.map(c=>[c.id,c]))
  const docs=[]
  const parents=new Map(), offsets=new Map()
  const needsVectors=((query&&!ref)||options.sync) && !options.lexical
  if(needsVectors) for(const c of cards){
    // Retain the section heading on each independent passage for long experiment notes.
    const body=c.body.replace(/\s+/g,' ')
    for(let i=0;i<body.length;i+=280){
      const text=c.title.slice(0,72)+'\n'+body.slice(i,i+310)
      const id=idFor(c.id+':'+i)
      parents.set(id,c.id)
      offsets.set(id,i)
      docs.push({id,text,digest:hash(text),include:matches(c)})
      if(i+310>=body.length) break
    }
  }
  let vector=null,warning=''
  if(docs.length){
    try{vector=await engine({key:hash(resolve(file)+'\0'+lab),docs,query:expanded})}
    catch(e){ warning='向量检索不可用，已切换到全文检索。'; if(options.strict) throw e }
  }
  const rank=new Map()
  const vote=(ids,w)=>[...new Set(ids.filter(id=>byId.has(id)))].forEach((id,i)=>rank.set(id,(rank.get(id)||0)+w/(16+i)))
  vote(lex,1)
  if(vector) vote(vector.hits.map(id=>parents.get(id)),1)
  const linked=new Map()
  for(const {id,idea} of links){
    if(!linked.has(id)) linked.set(id,[])
    linked.get(id).push(idea)
  }
  if(query) for(const c of keep){
    if(ref && c.idea===ref) rank.set(c.id,c.run?3:2)
    else if(ref && linked.get(c.id)?.includes(ref)) rank.set(c.id,1)
    else if(c.title.toLowerCase().includes(query.toLowerCase())) rank.set(c.id,(rank.get(c.id)||0)+.08)
    if(!ref && c.run && rank.has(c.id)) rank.set(c.id,rank.get(c.id)+.014)
    if(!ref && rank.has(c.id)) for(const words of aliases){
      const has=s=>words.some(w=>s.toLowerCase().includes(w.toLowerCase()))
      if(has(c.title)) rank.set(c.id,rank.get(c.id)+.11)
      else if(has(c.body)) rank.set(c.id,rank.get(c.id)+.022)
    }
  }
  const list=query?[...rank.keys()].sort((a,b)=>rank.get(b)-rank.get(a)).map(id=>byId.get(id)):keep
  const results=list.filter(c=>ref?rank.get(c.id)>=1:!query||rank.get(c.id)>=.018||c.body.toLowerCase().includes(query.toLowerCase()))
  const page=Math.max(0,Math.min(Math.ceil(results.length/12)-1,Number.isSafeInteger(options.page)?options.page:0))
  const hits=results.slice(page*12,page*12+12).map(c=>{
    const body=c.body.replace(/\s+/g,' ')
    const exact=query?body.toLowerCase().indexOf(query.toLowerCase()):-1
    const match=vector?.hits.find(id=>parents.get(id)===c.id)
    const start=exact>=0?Math.max(0,exact-80):offsets.get(match)||0
    const excerpt=(start?'…':'')+body.slice(start,start+360)+(start+360<body.length?'…':'')
    return {...c,excerpt,refs:(linked.get(c.id)||[]).slice(0,12)}
  })
  return {counts,total:results.length,page,warning,mode:vector?'hybrid':query?'lexical':'browse',vectors:vector?.count,updated:vector?.updated,hits}
}

export async function roundMemory(file,lab,round){
  const query=round.targetTitle || [lab.results.at(-1)?.title,lab.goal].filter(Boolean).join(' ')
  const result=await recall(file,lab.id,{query})
  const used=new Set(), records=[]
  const firstNegative=result.hits.find(h=>h.kind==='negative')
  for(const h of firstNegative?[firstNegative,...result.hits]:result.hits){
    const topic=h.idea||h.title.match(/#(\d+[a-z]?)/i)?.[1]||h.id
    if(topic===String(round.targetId)||used.has(topic)||h.kind==='idea') continue
    used.add(topic)
    records.push({kind:h.kind,title:h.title,origin:h.origin,runId:h.run,excerpt:h.excerpt})
    if(records.length>=6) break
  }
  return {mode:result.mode,query,records}
}
