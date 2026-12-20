import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { database } from './sqlite.js'
import { recall } from './memory.js'

// Local maintenance and inspection. Read indexed inputs only and never launch a research task.
const [query='',kind='',path='research.sqlite',requested]=process.argv.slice(2)
const file=resolve(path)
if(!existsSync(file)) throw Error('找不到 '+file)
const ids=database(file,db=>db.prepare('SELECT DISTINCT id FROM labs').all().map(x=>x.id))
const lab=requested||ids[0]
if(!ids.includes(lab)||(!requested && ids.length!==1)) throw Error('请选择课题 ID '+ids.join('、'))
const result=await recall(file,lab,{query,kind,sync:!query,strict:!query})
const {hits,...status}=result
console.log(JSON.stringify({...status,hits:hits.map(({title,origin,kind,excerpt,refs})=>({title,origin,kind,excerpt,refs}))},null,2))
