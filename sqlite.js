import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const hash = text => createHash('sha256').update(text).digest('hex')
const json = JSON.stringify
const schema = `
CREATE TABLE IF NOT EXISTS sources(
 path TEXT PRIMARY KEY, kind TEXT NOT NULL, metadata TEXT NOT NULL CHECK(json_valid(metadata)),
 digest TEXT NOT NULL, exporting INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS projects(
 source TEXT REFERENCES sources ON DELETE CASCADE, position INTEGER, data TEXT NOT NULL,
 id TEXT AS (data->>'id'), name TEXT AS (data->>'name'), PRIMARY KEY(source,position));
CREATE TABLE IF NOT EXISTS tasks(
 source TEXT REFERENCES sources ON DELETE CASCADE, position INTEGER, data TEXT NOT NULL,
 title TEXT AS (data->>'title'), prompt TEXT AS (data->>'prompt'), PRIMARY KEY(source,position));
CREATE TABLE IF NOT EXISTS sessions(
 source TEXT REFERENCES sources ON DELETE CASCADE, id TEXT, data TEXT NOT NULL,
 cursor INTEGER AS (json_extract(data,'$.cursor')), rounds INTEGER AS (json_extract(data,'$.rounds')),
 PRIMARY KEY(source,id));
CREATE TABLE IF NOT EXISTS execution_history(
 source TEXT REFERENCES sources ON DELETE CASCADE, position INTEGER, data TEXT NOT NULL,
 session_id TEXT AS (data->>'sessionId'), status TEXT AS (data->>'status'), idea_id TEXT AS (data->>'ideaId'),
 started_at TEXT AS (data->>'startedAt'), ended_at TEXT AS (data->>'endedAt'), PRIMARY KEY(source,position));
CREATE TABLE IF NOT EXISTS runs(
 source TEXT REFERENCES sources ON DELETE CASCADE, position INTEGER, data TEXT NOT NULL,
 run_id TEXT AS (data->>'runId'), phase TEXT AS (data->>'phase'), idea_id TEXT AS (data->>'ideaId'),
 title TEXT AS (data->>'title'), summary TEXT AS (data->>'summary'), model TEXT AS (data->>'model'),
 session_id TEXT AS (data->>'sessionId'), ended_at TEXT AS (data->>'endedAt'), PRIMARY KEY(source,position));
CREATE INDEX IF NOT EXISTS runs_idea ON runs(idea_id,phase);
CREATE VIEW IF NOT EXISTS experiments AS SELECT * FROM runs WHERE phase='experiment';
CREATE VIEW IF NOT EXISTS metrics AS SELECT r.source,r.run_id,r.idea_id,m.key AS metric,m.value,m.type
 FROM runs r,json_each(r.data,'$.metrics') m;
CREATE VIEW IF NOT EXISTS artifacts AS SELECT r.source,r.run_id,r.idea_id,a.value AS path
 FROM runs r,json_each(r.data,'$.artifacts') a;
CREATE VIEW IF NOT EXISTS labs AS SELECT source,data->>'$.lab.id' AS id,data->>'$.lab.goal' AS goal,
 data->>'$.lab.memory' AS memory,data->>'$.lab.permission' AS permission FROM sessions WHERE id='queue' AND json_type(data,'$.lab')='object';
CREATE TABLE IF NOT EXISTS documents(lab TEXT,name TEXT,body TEXT NOT NULL,PRIMARY KEY(lab,name));
CREATE TABLE IF NOT EXISTS sections(lab TEXT,name TEXT,position INTEGER,heading TEXT,body TEXT,
 PRIMARY KEY(lab,name,position), FOREIGN KEY(lab,name) REFERENCES documents ON DELETE CASCADE);
CREATE VIEW IF NOT EXISTS findings AS SELECT * FROM sections WHERE name='FINDINGS.md';
CREATE VIEW IF NOT EXISTS models AS SELECT * FROM sections WHERE name='BEST_MODEL.md';
CREATE VIEW IF NOT EXISTS experiment_log AS SELECT * FROM sections WHERE name='EXPERIMENT_LOG.md';
CREATE TABLE IF NOT EXISTS ideas(lab TEXT,id TEXT,position INTEGER,status TEXT,title TEXT,pending INTEGER,done INTEGER,
 detail TEXT,PRIMARY KEY(lab,id));
CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, bytes INTEGER, modified REAL, digest TEXT, content TEXT);
CREATE TABLE IF NOT EXISTS csv_rows(path TEXT REFERENCES files ON DELETE CASCADE, row_no INTEGER, data TEXT,
 PRIMARY KEY(path,row_no)) WITHOUT ROWID;
CREATE VIEW IF NOT EXISTS predictions AS SELECT path,row_no,data->>'subject' AS subject,data->>'trial' AS trial,
 data->>'run' AS run,data->>'seed_offset' AS seed_offset,CAST(data->>'p_left' AS REAL) AS p_left,
 CAST(data->>'p_right' AS REAL) AS p_right,CAST(data->>'p_feet' AS REAL) AS p_feet,
 CAST(data->>'p_tongue' AS REAL) AS p_tongue FROM csv_rows WHERE json_type(data,'$.p_left') IS NOT NULL;
CREATE VIEW IF NOT EXISTS round_records AS SELECT path,content->>'runId' AS run_id,content->>'phase' AS phase,
 content->>'ideaId' AS idea_id,content->>'status' AS status,content FROM files
 WHERE path LIKE '%.dsh-research/%.json' AND json_valid(content);
PRAGMA user_version=1;`

const schema2 = `
CREATE TABLE IF NOT EXISTS idea_references(lab TEXT,id TEXT,mentioned_id TEXT,
 PRIMARY KEY(lab,id,mentioned_id),FOREIGN KEY(lab,id) REFERENCES ideas ON DELETE CASCADE);
CREATE VIEW IF NOT EXISTS report_values AS
 SELECT f.path,j.fullkey,j.atom FROM files f,json_tree(CASE WHEN json_valid(f.content) THEN f.content END) j
 WHERE f.path LIKE '%.json' AND j.type IN ('real','integer','true','false');
CREATE VIEW IF NOT EXISTS idea_outcomes AS
 WITH ranked AS (
 SELECT l.id lab,e.idea_id,e.run_id,e.position,i.status,
 coalesce(e.data->>'$.metrics.passed',e.data->>'$.metrics.gate_passed',e.data->>'$.metrics.both_gates_passed') flag,
 row_number() OVER (PARTITION BY e.source,e.idea_id ORDER BY e.position DESC) n
 FROM experiments e JOIN labs l ON l.source=e.source
 LEFT JOIN ideas i ON i.lab=l.id AND i.id=e.idea_id)
 SELECT lab,idea_id,run_id,position,status,CASE
 WHEN status LIKE '%discard%' OR status LIKE '%未晋级%' OR status LIKE '%未过线%' OR status LIKE '%淘汰%'
 OR status LIKE '%止步%' OR replace(status,' ','') LIKE '%passed=false%' THEN 'bad'
 WHEN replace(status,' ','') LIKE '%passed=true%' OR status LIKE '%晋级%' OR status LIKE '%保留作%'
 OR status LIKE '%keep%' THEN 'good'
 WHEN flag=1 THEN 'good' WHEN flag=0 THEN 'bad' ELSE 'unknown' END verdict
 FROM ranked WHERE n=1;
CREATE VIEW IF NOT EXISTS overview AS
 SELECT lab,verdict,count(*) AS total FROM idea_outcomes GROUP BY lab,verdict;
PRAGMA user_version=2;`

export function database(file, fn, write=false) {
  mkdirSync(dirname(file),{recursive:true})
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;')
    const version = db.prepare('PRAGMA user_version').get().user_version
    if (version > 2) throw new Error('科研数据库版本过高')
    if (!version) db.exec('BEGIN IMMEDIATE;'+schema+'COMMIT;')
    if (version<2) db.exec('BEGIN IMMEDIATE;'+schema2+'COMMIT;')
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    const result = fn(db)
    db.exec('COMMIT')
    return result
  } finally { db.close() }
}

// Split arrays into ordered records without dropping unknown plugin fields.
export function saveSource(db,path,value,exporting=0) {
  const raw=json(value), data=JSON.parse(raw)
  const lists={}
  let kind='object', meta=data
  if (Array.isArray(data)) {
    kind=path.endsWith('.projects.json')?'projects':'tasks'
    lists[kind]=data
    meta=null
  } else if (Array.isArray(data?.tasks)) {
    lists.tasks=data.tasks
    data.tasks=[]
    kind='queue'
  } else if (data?.sessions && typeof data.sessions==='object') {
    kind='state'
    const queue=data.sessions.queue
    if (Array.isArray(queue?.receipts)) { lists.execution_history=queue.receipts; queue.receipts=[] }
    if (Array.isArray(queue?.lab?.results)) { lists.runs=queue.lab.results; queue.lab.results=[] }
    lists.sessions=data.sessions
    data.sessions={}
  }
  db.prepare('DELETE FROM sources WHERE path=?').run(path)
  db.prepare('INSERT INTO sources VALUES(?,?,?,?,?)').run(path,kind,json(meta),hash(raw),exporting)
  for (const [name,list] of Object.entries(lists)) {
    const insert=db.prepare('INSERT INTO '+name+'(source,'+(name==='sessions'?'id':'position')+',data) VALUES(?,?,?)')
    for (const [key,item] of Object.entries(list)) insert.run(path,key,json(item))
  }
}

export function loadSource(db,path) {
  const row=db.prepare('SELECT * FROM sources WHERE path=?').get(path)
  if (!row) return
  const list=name=>db.prepare('SELECT data FROM '+name+' WHERE source=? ORDER BY position').all(path).map(r=>JSON.parse(r.data))
  const value=JSON.parse(row.metadata)
  switch (row.kind) {
    case 'projects': case 'tasks': return list(row.kind)
    case 'queue': value.tasks=list('tasks'); break
    case 'state': {
      value.sessions=Object.fromEntries(db.prepare('SELECT id,data FROM sessions WHERE source=? ORDER BY rowid').all(path).map(r=>[r.id,JSON.parse(r.data)]))
      const q=value.sessions.queue
      if (Array.isArray(q?.receipts)) q.receipts=list('execution_history')
      if (Array.isArray(q?.lab?.results)) q.lab.results=list('runs')
    }
  }
  return value
}

// SQLite commits first. An interrupted JSON export must never roll back a delivery.
export function sqlStorage(file,readFile,writeFile,warn) {
  const flush=async(path,value)=>{
    await writeFile(path,value)
    database(file,db=>db.prepare('UPDATE sources SET exporting=0 WHERE path=? AND digest=?').run(path,hash(json(value))),true)
  }
  return {
    async read(path) {
      const key=resolve(path)
      const local=await readFile(path)
      const digest=local===undefined?null:hash(json(local))
      const {value,repair}=database(file,db=>{
        const row=db.prepare('SELECT digest,exporting FROM sources WHERE path=?').get(key)
        if (digest && !row?.exporting && digest!==row?.digest) saveSource(db,key,local)
        return {value:loadSource(db,key),repair:row && (row.exporting || !digest)}
      },true)
      if (repair) await flush(key,value)
      return value
    },
    async write(path,value) {
      const key=resolve(path)
      const catalog=key.endsWith('.projects.json')
      const previous=database(file,db=>{
        const old=catalog && loadSource(db,key)
        saveSource(db,key,value,1)
        return old
      },true)
      try { await flush(key,value) } catch(error) {
        if (catalog) {
          database(file,db=>previous===undefined
            ? db.prepare('DELETE FROM sources WHERE path=?').run(key)
            : saveSource(db,key,previous),true)
          throw error
        }
        warn('SQLite 已提交，兼容文件待恢复 '+error.message)
      }
    },
    discard(path) { database(file,db=>db.prepare('DELETE FROM sources WHERE path=?').run(resolve(path)),true) }
  }
}

export function syncMemory(file,lab,docs,parse) {
  const parsed=docs['BACKLOG.md'] ? parse(docs['BACKLOG.md']) : []
  return database(file,db=>{
    const previous=db.prepare('SELECT body FROM documents WHERE lab=? AND name=?')
    const section=db.prepare('INSERT INTO sections VALUES(?,?,?,?,?)')
    for (const [name,body] of Object.entries(docs)) {
      if (previous.get(lab,name)?.body===body && !(name==='BACKLOG.md' &&
          db.prepare('SELECT count(*) n FROM ideas WHERE lab=? AND position>=0').get(lab).n!==parsed.length)) continue
      db.prepare('INSERT OR REPLACE INTO documents VALUES(?,?,?)').run(lab,name,body)
      body.split(/(?=^#{1,6} )/m).forEach((part,i)=>section.run(lab,name,i,part.split('\n',1)[0].trim(),part))
      if (name==='BACKLOG.md') {
        const lines=new Map()
        for (const line of body.split(/\r?\n/)) {
          const match=line.match(/^\s*\|\s*#?(\d+[a-z]?)\s*\|/i)
          if (match) lines.set(match[1].toLowerCase(),line)
        }
        db.prepare('DELETE FROM ideas WHERE lab=?').run(lab)
        const add=db.prepare('INSERT INTO ideas VALUES(?,?,?,?,?,?,?,?)')
        const link=db.prepare('INSERT OR IGNORE INTO idea_references VALUES(?,?,?)')
        const active=new Set(parsed.map(r=>r.id))
        const insert=(r,i)=>{
          const line=lines.get(r.id)??''
          add.run(lab,r.id,i,r.status,r.title,+r.pending,+r.done,line)
          for (const m of line.matchAll(/#(\d+[a-z]?)/gi)) {
            if (m[1]!==r.id) link.run(lab,r.id,m[1].toLowerCase())
          }
        }
        parsed.forEach(insert)
        // Legacy "# | 想法 | 状态/结果" tables are historical only.
        const legacy=new Map()
        let historical=false
        for (const line of body.split(/\r?\n/)) {
          if (!/^\s*\|/.test(line)) { historical=false; continue }
          const [,id,title,status]=line.split('|').map(v=>v.trim())
          if (id==='#' || id==='ID') historical=id==='#' && title==='想法'
          if (historical && /^\d+$/.test(id) && !active.has(id) && status)
            legacy.set(id,{id,title,status,pending:false,done:true})
        }
        ;[...legacy.values()].forEach((r,i)=>insert(r,-i-1))
      }
    }
    const ideas=db.prepare('SELECT id,status,title,pending,done FROM ideas WHERE lab=? AND position>=0 ORDER BY position').all(lab)
      .map(r=>({...r,pending:!!r.pending,done:!!r.done}))
    const outcomes=db.prepare('SELECT run_id,verdict FROM idea_outcomes WHERE lab=? ORDER BY position DESC').all(lab)
    return {ideas,outcomes,docs:Object.fromEntries(db.prepare('SELECT name,body FROM documents WHERE lab=?').all(lab).map(r=>[r.name,r.body]))}
  },true)
}
