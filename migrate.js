import { readdir, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { database, saveSource, loadSource } from './sqlite.js'
import { indexFiles } from './archive.js'
import { memorySnapshot } from './research.js'
import { parseIdeas } from './index.js'

const root=resolve(process.argv[2]||'.')
const queue=join(root,'auto-round-queue.json')
const file=join(root,'research.sqlite')
const sources=new Map()
for (const path of [queue,queue+'.state.json',queue+'.projects.json']) {
  try { sources.set(path,JSON.parse(await readFile(path,'utf8'))) }
  catch(err) { if (path!==queue+'.projects.json'||err.code!=='ENOENT') throw err }
}
const lab=sources.get(queue+'.state.json').sessions.queue.lab
const names=[]
async function scan(dir) {
  for (const entry of await readdir(join(root,dir),{withFileTypes:true})) {
    const path=join(dir,entry.name)
    if (entry.isDirectory()) await scan(path)
    else if (entry.isFile() && !/\.sqlite(?:-.*)?$/i.test(path)) names.push(path)
  }
}
await scan('results')
await scan(join('.dsh-research',lab.id))
const updated=await indexFiles(file,root,names)
const memory=await memorySnapshot(root,lab,parseIdeas,file)
assert(memory.ready && memory.ideas.length)
for (const [path,value] of sources) assert.deepEqual(JSON.parse(await readFile(path,'utf8')),value)
database(file,db=>{
  for (const [path,value] of sources) {
    const old=loadSource(db,path)
    if (old===undefined) saveSource(db,path,value)
    else assert.deepEqual(old,value,'SQLite 与兼容文件有差异，请先通过插件同步，不覆盖任何调度状态')
    assert.deepEqual(loadSource(db,path),value)
  }
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  console.log({file,updated})
  for (const table of ['tasks','sessions','labs','execution_history','runs','experiments','metrics','artifacts','documents','ideas','findings','files','csv_rows','predictions','round_records']) {
    console.log(table,db.prepare('SELECT count(*) n FROM '+table).get().n)
  }
},true)
