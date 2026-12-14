import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { database } from './sqlite.js'

// Preserve CSV fields as strings, including leading zeroes and embedded newlines.
export function* csvRecords(text) {
  let headers, row=[], field='', quoted=false
  for (let i=0;i<=text.length;i++) {
    const c=text[i]
    if (quoted) {
      if (c==='"' && text[i+1]==='"') { field+='"'; i++ }
      else if (c==='"') quoted=false
      else if (c===undefined) throw new Error('CSV 引号未闭合')
      else field+=c
    } else if (c==='"' && !field) quoted=true
    else if (c===',') { row.push(field); field='' }
    else if (c==='\r' || c==='\n' || c===undefined) {
      if (row.length || field) {
        row.push(field)
        if (!headers) {
          headers=row
          if (new Set(headers).size!==headers.length) throw new Error('CSV 重复列名')
        } else {
          if (headers.length!==row.length) throw new Error('CSV 列数不一致')
          yield Object.fromEntries(headers.map((name,j)=>[name,row[j]]))
        }
      }
      row=[]
      field=''
    } else field+=c
  }
}

// Keep this index separate from acceptance. It includes failed and unverified runs.
export async function indexFiles(file,cwd,paths) {
  const root=await realpath(cwd)
  const known=database(file,db=>new Map(db.prepare('SELECT path,bytes,modified FROM files').all().map(r=>[r.path,r])))
  const inputs=[]
  for (const name of new Set(paths)) {
    const path=await realpath(resolve(root,name))
    const rel=relative(root,path)
    if (isAbsolute(rel) || rel==='..' || rel.startsWith('..'+sep)) throw new Error('文件超出工作区 '+name)
    const info=await stat(path)
    const key=path.replaceAll('\\','/')
    const old=known.get(key)
    if (!info.isFile() || (old?.bytes===info.size && old.modified===info.mtimeMs)) continue
    let digest=null, content=null
    if (/\.(json|csv)$/i.test(path) && info.size<=32*1024*1024) {
      const bytes=await readFile(path)
      const after=await stat(path)
      if (after.mtimeMs!==info.mtimeMs || bytes.length!==info.size) throw new Error('文件正在变化 '+name)
      digest=createHash('sha256').update(bytes).digest('hex')
      const encoding=bytes[0]===255 && bytes[1]===254 ? 'utf-16le' :
        bytes[0]===254 && bytes[1]===255 ? 'utf-16be' : 'utf-8'
      content=new TextDecoder(encoding,{fatal:true}).decode(bytes)
    }
    inputs.push([key,info.size,info.mtimeMs,digest,content])
  }
  if (!inputs.length) return 0
  database(file,db=>{
    const put=db.prepare('INSERT OR REPLACE INTO files VALUES(?,?,?,?,?)')
    const row=db.prepare('INSERT INTO csv_rows VALUES(?,?,?)')
    for (const input of inputs) {
      put.run(...input)
      const [path,,,,content]=input
      if (content && /\.csv$/i.test(path)) {
        let n=0
        try { for (const record of csvRecords(content)) row.run(path,++n,JSON.stringify(record)) }
        catch (err) { throw new Error(path+' '+err.message) }
      }
    }
  },true)
  return inputs.length
}
