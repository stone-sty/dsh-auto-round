import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { database,sqlStorage,syncMemory } from '../sqlite.js'
import { parseIdeas } from '../index.js'
import { indexFiles } from '../archive.js'

async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'research-sql-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'research.sqlite')
  return {dir,file,query:sql=>database(file,db=>db.prepare(sql).all().map(r=>({...r})))}
}

test('SQL recovers missing or interrupted exports while allowing edits after a successful export',async t=>{
  const {dir,file,query}=await setup(t)
  const path=join(dir,'queue.json')
  let local=['first'],fail=false
  const open=()=>sqlStorage(file,async()=>local,async(_,v)=>{
    if(fail) throw Error('export failed')
    local=v
  },()=>{})
  assert.deepEqual(await open().read(path),local)
  fail=true
  const next={tasks:[{title:'new',prompt:'a'}],extra:true}
  await open().write(path,next)
  fail=false
  assert.deepEqual(await open().read(path),next)
  assert.deepEqual(local,next)
  local=undefined
  assert.deepEqual(await open().read(path),next)
  local=['edited']
  assert.deepEqual(await open().read(path),local)
  assert.equal(query('SELECT count(*) n FROM tasks')[0].n,1)
  assert.throws(()=>database(file,db=>db.exec('DELETE FROM sources; INSERT INTO nonexistent VALUES(1)'),true))
  assert.deepEqual(query('SELECT data FROM tasks'),[{data:'"edited"'}])
})

test('SQL verdicts count only the latest accepted experiment per idea, not historical or unaccepted entries',async t=>{
  const {file,dir,query}=await setup(t)
  const data={sessions:{queue:{receipts:[{status:'stopped'}],lab:{id:'x',results:[
    {runId:'1',phase:'experiment',ideaId:'1',metrics:{passed:true}},
    {runId:'2',phase:'experiment',ideaId:'1',metrics:{passed:true},artifacts:['a']},
    {runId:'3',phase:'experiment',ideaId:'2',metrics:{accuracy:0.5}},
    {runId:'4',phase:'review'}
  ]}}}}
  const store=sqlStorage(file,async()=>undefined,async()=>{},assert.fail)
  const path=join(dir,'state.json')
  await store.write(path,data)
  assert.deepEqual(await store.read(path),data)
  const docs={'BACKLOG.md':'| ID | 状态 | 研究方向 |\n| 1 | done（discard） | foo |\n| 2 | done（晋级） | #1 |\n| 3 | done | bar |\n\n| # | 想法 | 状态 |\n| 0 | old | 放弃 |'}
  const result=syncMemory(file,'x',docs,parseIdeas)
  assert.equal(result.ideas.length,3)
  assert.deepEqual(result.outcomes.map(r=>[r.run_id,r.verdict]),[['3','good'],['2','bad']])
  assert.equal(query('SELECT * FROM ideas').length,4)
  assert.equal(query('SELECT * FROM metrics').length,3)
  assert.equal(query('SELECT * FROM artifacts').length,1)
  assert.equal(query('SELECT * FROM idea_references').length,1)
  assert.deepEqual(query('PRAGMA foreign_key_check'),[])
})

test('historical UTF-16 JSON and multiline CSV survive incremental indexing',async t=>{
  const {file,dir,query}=await setup(t)
  const paths=['report.json','sample.csv']
  await writeFile(join(dir,paths[0]),'\uFEFF{"score":42}','utf16le')
  await writeFile(join(dir,paths[1]),'id,text\r\n01,"a,b\n""quoted"""\r\n')
  assert.equal(await indexFiles(file,dir,paths),2)
  assert.equal(await indexFiles(file,dir,paths),0)
  assert.equal(query('SELECT atom FROM report_values')[0].atom,42)
  assert.deepEqual(JSON.parse(query('SELECT data FROM csv_rows')[0].data),{id:'01',text:'a,b\n"quoted"'})
  await writeFile(join(dir,paths[1]),'id,text\n2,new')
  await indexFiles(file,dir,paths)
  assert.equal(query('SELECT * FROM csv_rows').length,1)
})
