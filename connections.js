import { database } from './sqlite.js'
import { recall } from './memory.js'
import { contrast } from './audit.js'

const tables='CREATE TABLE IF NOT EXISTS research_grants(source TEXT,target TEXT,PRIMARY KEY(source,target));'+
  'CREATE TABLE IF NOT EXISTS transfer_pins(source TEXT,target TEXT,run TEXT,digest TEXT,PRIMARY KEY(source,target,run));'

function sources(db,lab){
  return db.prepare("SELECT l.id,coalesce(s.data->>'$.lab.name',p.name,l.id) name FROM labs l JOIN sessions s ON s.source=l.source AND s.id='queue' LEFT JOIN projects p ON p.id=l.id WHERE l.id<>?").all(lab)
}
function check(ok){if(!ok)throw Error('来源课题不可用或尚未授权共享。')}
function granted(db,source,target){
  return source!==target&&db.prepare('SELECT 1 FROM research_grants WHERE source=? AND target=?').get(source,target)
}
function allowed(db,lab,peer){
  check(sources(db,lab).some(r=>r.id===peer)&&granted(db,peer,lab))
}
function current(db,source,run){
  return db.prepare("SELECT c.digest,c.body,c.title,c.idea,c.kind FROM memory_cards c JOIN labs l ON l.id=c.lab JOIN experiments e ON e.source=l.source AND e.run_id=c.run WHERE c.lab=? AND c.run=? AND trim(coalesce(nullif(e.summary,''),e.title))=c.body").get(source,run)
}
function summary(c,source,run){
  return {source:source.id,name:source.name,run,idea:c.idea,title:c.title,kind:c.kind,excerpt:c.body.replace(/\s+/g,' ').slice(0,360)}
}
function pinned(db,lab,peers){
  const list=[]
  for(const pin of db.prepare('SELECT * FROM transfer_pins WHERE target=? ORDER BY rowid DESC').all(lab)){
    const peer=peers.find(x=>x.id===pin.source)
    if(!peer||!granted(db,peer.id,lab))continue
    const c=current(db,peer.id,pin.run)
    if(c&&c.digest===pin.digest)list.push(summary(c,peer,pin.run))
  }
  return list
}
export function settings(file,lab,{action,peer,enabled,run,digest}={}){
  return database(file,db=>{
    db.exec(tables)
    const peers=sources(db,lab)
    if(action==='grant'){
      check(typeof enabled==='boolean'&&peers.some(p=>p.id===peer))
      if(enabled)db.prepare('INSERT OR IGNORE INTO research_grants VALUES(?,?)').run(lab,peer)
      else{
        db.prepare('DELETE FROM research_grants WHERE source=? AND target=?').run(lab,peer)
        db.prepare('DELETE FROM transfer_pins WHERE source=? AND target=?').run(lab,peer)
      }
    }
    if(action==='pin'){
      allowed(db,lab,peer)
      check(typeof enabled==='boolean'&&typeof run==='string')
      if(enabled){
        const card=current(db,peer,run)
        if(!card||card.digest!==digest)throw Error('来源已经更新，请重新检索。')
        db.prepare('INSERT OR REPLACE INTO transfer_pins VALUES(?,?,?,?)').run(peer,lab,run,digest)
      }else db.prepare('DELETE FROM transfer_pins WHERE source=? AND target=? AND run=?').run(peer,lab,run)
    }
    return {peers:peers.map(p=>({...p,incoming:!!granted(db,p.id,lab),outgoing:!!granted(db,lab,p.id)})),
      pins:pinned(db,lab,peers)}
  },true)
}
export async function transferSearch(file,lab,{peer,query,lexical}){
  const input=String(query??'').trim()
  if(!input)throw Error('请填写想迁移的方法或研究问题。')
  database(file,db=>{db.exec(tables);allowed(db,lab,peer)},true)
  const result=await recall(file,peer,{kind:'experiment',query:input,lexical:lexical===true})
  // Check again after inference in case the source revoked sharing.
  return database(file,db=>{
    allowed(db,lab,peer)
    const source=sources(db,lab).find(x=>x.id===peer)
    return {warning:result.warning,hits:result.hits.flatMap(c=>{
      if(!c.run||current(db,peer,c.run)?.digest!==c.digest)return []
      return [{...summary(c,source,c.run),digest:c.digest}]
    })}
  })
}
export function transfersForRound(file,lab){
  return database(file,db=>{
    db.exec(tables)
    return pinned(db,lab,sources(db,lab)).slice(0,3)
  },true)
}

export async function graph(file,lab,eeg){
  await recall(file,lab)
  return database(file,db=>{
    const cards=db.prepare('SELECT c.id,c.kind,c.idea,c.run,c.title,c.origin FROM memory_cards c LEFT JOIN labs l ON l.id=c.lab LEFT JOIN experiments e ON e.source=l.source AND e.run_id=c.run WHERE c.lab=? ORDER BY e.position').all(lab)
    const nodes=new Map(), owners=new Map(), citations=new Map()
    for(const c of cards){
      if(!c.idea||(!c.run&&c.kind!=='idea'))continue
      if(!nodes.has(c.idea)||c.run)nodes.set(c.idea,{id:c.idea,card:c.id,title:c.title,run:c.run,refs:[],evidence:[]})
      owners.set(c.id,c.idea)
    }
    const canonical=id=>nodes.has(id)?id:eeg&&id==='38a'&&nodes.has('38')?'38':null
    const index=new Map(cards.map(c=>[c.id,c]))
    for(const link of db.prepare("SELECT id,idea FROM memory_links WHERE lab=? AND relation='mentions'").all(lab)){
      const to=canonical(link.idea), from=owners.get(link.id)
      if(!to||from===to)continue
      if(from){
        const node=nodes.get(from)
        if(!node.refs.includes(to))node.refs.push(to)
      }else{
        const item=index.get(link.id)
        if(!item||!['method','finding','paper','review'].includes(item.kind))continue
        if(!citations.has(item.id))citations.set(item.id,item)
        const refs=nodes.get(to).evidence
        if(!refs.includes(item.id))refs.push(item.id)
      }
    }
    for(const c of cards)if(c.idea&&!c.run&&c.kind!=='idea'&&nodes.has(c.idea)){
      citations.set(c.id,c)
      const refs=nodes.get(c.idea).evidence
      if(!refs.includes(c.id))refs.unshift(c.id)
    }
    const controls=new Map(db.prepare("SELECT e.run_id AS run, b.idea_id AS control FROM experiments e JOIN labs l ON l.source=e.source JOIN experiments b ON b.source=e.source AND b.run_id=(e.data->>'$.audit.controlRun') WHERE l.id=?").all(lab).map(x=>[x.run,String(x.control)]))
    for(const node of nodes.values()){
      const control=controls.get(node.run)||(eeg?contrast(node.id):null)
      if(node.run && control&&nodes.has(control))node.control=control
    }
    return {nodes:[...nodes.values()],citations:Object.fromEntries(citations)}
  })
}
