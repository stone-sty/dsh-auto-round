import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { resolve, relative, isAbsolute } from 'node:path'
import { csvRecords } from './archive.js'
import { scoreFor } from './memory.js'
import { database } from './sqlite.js'

const subjects=Array.from({length:9},(_,i)=>'A0'+(i+1))
const seeds=['0','1000','2000']
const mean=a=>a.reduce((sum,x)=>sum+x,0)/a.length
const label=p=>p.indexOf(Math.max(...p))+1
const fraction=v=>typeof v==='string' && v.trim()!=='' && Number.isFinite(+v) && +v>=0 && +v<=1
const digest=b=>createHash('sha256').update(b).digest('hex')
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const number=(v,n)=>/^(0|[1-9]\d*)$/.test(v)&&+v<n
const frozen={
  power:'results/ms-power-dev-3seed/power-dev.csv',
  31:'results/idea27-topo4-3seed/topo-dev.csv',
  34:'results/idea34-ea-3seed/ea-dev.csv',
  38:'results/idea38-supcon48a-3seed/supcon48a-dev.csv',
  49:'results/idea49-hier-3seed/hier-dev.csv'
}
// Explicit primary contrasts, never inferred from mentions or nearest neighbours.
export function contrast(id) {
  const i=Number(id)
  if(i===32)return 'power'
  if([33,34].includes(i))return '31'
  if([35,36,38,39,40].includes(i))return '34'
  if([41,42,43,44,45,49,50,51].includes(i))return '38'
  if(i===46)return '45'
  if(i>=52&&i<=63)return '49'
  return null
}
async function inside(root,name){
  const file=await realpath(resolve(root,name)), rel=relative(root,file)
  check(rel&&!isAbsolute(rel)&&!/^\.{2}([\\/]|$)/.test(rel),'证据路径越出工作区')
  return file
}
async function devLabels(root){
  const file=await inside(root,'results/eval_toolbox/batch.sqlite')
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    const split=JSON.parse(db.prepare("SELECT value FROM settings WHERE name='split_id'").get().value)
    const read=db.prepare("SELECT json_extract(value,?) AS dev FROM settings WHERE name='labels'")
    const y=subjects.map(s=>JSON.parse(read.get('$.'+s+'[4]').dev))
    check(y.every(row=>row?.length===48&&row.every(v=>[1,2,3,4].includes(v))),'开发集标签缺失')
    return {split,y}
  }finally{db.close()}
}
export function predictions(text,{split,y}){
  const trials=subjects.map(()=>Array.from({length:48},()=>[]))
  let n=0
  for(const row of csvRecords(text)){
    const i=subjects.indexOf(row.subject),k=seeds.indexOf(row.seed_offset)
    check(row.split_id===split&&row.run==='5','数据划分或 run 编号不符')
    check(i>=0&&k>=0&&number(row.trial,48),'被试、种子或试次编号无效')
    const t=trials[i][+row.trial]
    check(!t[k],'预测存在重复试次')
    const p=['p_left','p_right','p_feet','p_tongue'].map(c=>row[c])
    check(p.every(fraction)&&Math.abs(mean(p.map(Number))*4-1)<=1e-5,'预测概率无效或总和偏离 1')
    t[k]=p.map(Number)
    n++
  }
  check(n===1296,'预测覆盖不完整，收到 '+n+' / 1296 行')
  const voted=trials.map(row=>row.map(t=>label(t[0].map((_,j)=>mean(t.map(p=>p[j]))))))
  const single=trials.map((row,i)=>mean(row.map((t,j)=>mean(t.map(p=>+(label(p)===y[i][j]))))))
  const ensemble=voted.map((row,i)=>mean(row.map((v,j)=>+(v===y[i][j]))))
  return {trials,voted,single,ensemble}
}

function interaction(text,compare,m){
  const seen=new Set(), delta=[]
  for(const row of csvRecords(text)){
    const key=[row.subject,row.hold,row.arm,row.seed_offset].join('/')
    check(subjects.includes(row.subject)&&number(row.hold,4)&&['a0','a1'].includes(row.arm)&&
      seeds.includes(row.seed_offset)&&!seen.has(key)&&fraction(row.ba_ft)&&fraction(row.ba_lr),'配对分折数据缺失、重复或无效')
    seen.add(key)
    delta.push((row.arm==='a1'?1:-1)*(row.ba_ft-row.ba_lr))
  }
  check(seen.size===216,'分折配对覆盖不完整')
  compare('交互效应 D（pp）',m.interaction_pp,mean(delta)*200,.0051)
  compare('训练记录',m.n_trainings,seen.size)
}

function special(id,text,ref,y,compare,m,report){
  if(id==='47'){
    const seen=new Set()
    let hits=0,same=0,shift
    for(const r of csvRecords(text)){
      const i=subjects.indexOf(r.subject),key=i+'/'+r.trial
      check(i>=0&&number(r.trial,48)&&!seen.has(key)&&[r.bispect_pred,r.label,r.ens38a_pred].every(v=>/^[1-5]$/.test(v)),'双谱预测键或预测类别无效')
      shift??=+r.label-y[i][r.trial]
      check([0,1].includes(shift)&&+r.label-shift===y[i][r.trial]&&+r.ens38a_pred-shift===ref.voted[i][r.trial]&&
        +r.bispect_pred-shift>=1&&+r.bispect_pred-shift<=4,'双谱对照预测或标签不符')
      seen.add(key)
      hits+=+(r.label===r.bispect_pred)
      same+=+(r.bispect_pred===r.ens38a_pred)
    }
    check(seen.size===432,'双谱预测覆盖不完整')
    if(shift)report.notes.push('432 行标签与对照类别均偏移 +1，三列使用 2–5 编码。统一减 1 后核对，未修改原文件。')
    compare('双谱准确率',m.gate_a_accuracy,hits/432,.000051)
    compare('预测一致率',m.gate_b_error_agreement,same/432,.000051)
    return
  }
  // Pairwise Jensen-Shannon ranking. Select the deferred trials without consulting labels.
  const kl=(p,q)=>p>0?p*Math.log2(2*p/(p+q)):0
  const divergence=t=>mean([[0,1],[0,2],[1,2]].map(([a,b])=>t[a].reduce((s,p,j)=>{
    const q=t[b][j]
    return s+(kl(p,q)+kl(q,p))/2
  },0)))
  const kept=ref.trials.map((row,i)=>mean(row.map((t,j)=>({j,v:divergence(t)}))
    .sort((a,b)=>b.v-a.v||a.j-b.j).slice(10).map(({j})=>+(ref.voted[i][j]===y[i][j]))))
  compare('保留试次准确率（%）',m.kept_mean_accuracy_pp,mean(kept)*100,.0051)
  compare('错误率下降（pp）',m.mean_error_rate_reduction_pp,(mean(kept)-mean(ref.ensemble))*100,.0051)
  compare('改善人数',m.subjects_reduced,kept.filter((x,i)=>x>ref.ensemble[i]+1e-10).length)
}

export async function auditRuns(cwd,runs,{eeg=false,reference}={}){
  const root=await realpath(cwd), cache=new Map()
  let truth=reference
  const output=[]
  for(const r of runs.filter(x=>x.phase==='experiment')){
    const id=String(r.ideaId),m=r.metrics||{},s=scoreFor(r,eeg)
    const report={run:r.runId,idea:id,title:r.title,at:new Date().toISOString(),status:'limited',checks:[],files:[],notes:[]}
    output.push(report)
    const compare=(name,reported,computed,tolerance=0)=>{
      if(reported==null)return
      report.checks.push({name,reported,computed,ok:Number.isFinite(reported)&&Math.abs(reported-computed)<=tolerance})
    }
    async function read(path){
      check(path,'缺少指定的预测文件')
      if(!cache.has(path)){
        const file=await inside(root,path)
        check((await stat(file)).size<=16*1024*1024,'审查文件超过 16 MiB')
        const bytes=await readFile(file)
        cache.set(path,{path,sha256:digest(bytes),text:bytes.toString('utf8').replace(/^\uFEFF/,'')})
      }
      const {sha256,text}=cache.get(path)
      if(!report.files.some(x=>x.path===path))report.files.push({path,sha256})
      return text
    }
    try{
      const legacy=eeg && !m.graz_t_run5
      const csv=(r.artifacts||[]).filter(x=>x.endsWith('.csv'))
      if(legacy && id==='64'){
        interaction(await read(csv.find(p=>p.endsWith('/subject-run.csv'))),compare,m)
        report.notes.push('按 9 人 × 4 折 × 2 臂 × 3 种子复算交互效应，不核验训练过程。')
      }else if(s.protocol||legacy&&['47','48'].includes(id)){
        truth??=await devLabels(root)
        report.split=truth.split
        const load=async path=>predictions(await read(path),truth)
        if(legacy&&['47','48'].includes(id)){
          special(id,id==='47'?await read(csv.find(p=>p.endsWith('/bispect-dev-preds.csv'))):null,
            await load(frozen[38]),truth.y,compare,m,report)
        }else{
          const target=legacy?({31:frozen[31],38:frozen[38],45:frozen[38]}[id]||csv.find(p=>p.endsWith('dev.csv'))):r.audit?.predictions
          if(!target){report.notes.push('未指定开发集预测文件，不能通过汇总数字复算。');continue}
          const cand=await load(target)
          compare('单模型准确率',s.single,mean(cand.single),.000051)
          compare('集成准确率',s.ensemble,mean(cand.ensemble),.000051)
          const base=legacy?contrast(id):null
          const control=legacy?frozen[base==='45'?'38':base]:r.audit?.control
          if(control){
            const b=await load(control)
            const mode=s.single==null&&s.ensemble!=null?'ensemble':'single'
            const baseMode=legacy?(id==='46'?'ensemble':'single'):mode
            const diffs=cand[mode].map((v,i)=>(v-b[baseMode][i])*100)
            report.bySubject=diffs
            compare('相对对照（pp）',s.delta,mean(diffs),.0051)
            compare('改善人数',s.improved,diffs.filter(x=>x>1e-8).length)
            if(legacy&&id==='45')report.notes.push('同一组权重，集成预测与单模型均值配对。')
          }else if(s.delta!=null||s.improved!=null)report.notes.push('未提供对照预测，未核验配对差异。')
          if(legacy&&id==='31')report.notes.push('复算冻结 Topo4 分数，不复核候选筛选门槛。')
        }
      }else if(r.audit?.paired){
        const seen=new Set(),a=[],b=[]
        for(const row of csvRecords(await read(r.audit.paired))){
          check(row.subject?.trim()&&!seen.has(row.subject.trim())&&fraction(row.accuracy)&&fraction(row.baseline_accuracy),'配对表被试重复或准确率无效')
          seen.add(row.subject.trim());a.push(+row.accuracy);b.push(+row.baseline_accuracy)
        }
        check(a.length>0,'配对表为空')
        compare('平均准确率',m.accuracy,mean(a),.000051)
        compare('相对对照（pp）',m.delta_pp,(mean(a)-mean(b))*100,.0051)
        compare('改善人数',m.improved_subjects,a.filter((x,i)=>x>b[i]).length)
        report.notes.push('从被试表复算，未核对原始试次。')
      }else{
        report.notes.push('没有适配的复算规则或被试配对表。')
      }
      if(report.checks.length)report.status=report.checks.every(x=>x.ok)?'match':'conflict'
      const mismatches=report.checks.filter(c=>!c.ok)
      if(legacy && mismatches.length && mismatches.every(c=>
        Math.abs(c.reported-c.computed)<=(c.name.endsWith('准确率') ? .0001 : c.name.endsWith('（pp）') ? .01 : 0))){
        report.notes.push(id==='46'?'历史差值由两项已舍入准确率相减，复算使用原始概率。':'历史值与复算值差异不超过 0.01 个百分点，请核对取舍精度。')
        report.status='attention'
      }
      if(report.status==='match'&&report.notes.some(note=>note.includes('偏移 +1')))report.status='attention'
    }catch(err){
      report.status=err.code==='ENOENT'?'limited':'conflict'
      report.notes.push(err.code==='ENOENT'?'复算所需文件不存在。':err.message)
    }
  }
  return output
}

export function auditHistory(file,lab,reports=[]){
  return database(file,db=>{
    db.exec('CREATE TABLE IF NOT EXISTS evidence_reviews(lab TEXT,run TEXT,at TEXT,body TEXT,PRIMARY KEY(lab,run,at))')
    const put=db.prepare('INSERT OR IGNORE INTO evidence_reviews VALUES(?,?,?,?)')
    for(const r of reports)put.run(lab,r.run,r.at,JSON.stringify(r))
    const rows=db.prepare('SELECT body FROM evidence_reviews WHERE lab=? ORDER BY at DESC').all(lab)
    const latest=new Map(),first=new Map()
    for(const row of rows){
      const r=JSON.parse(row.body)
      if(!latest.has(r.run))latest.set(r.run,r)
      if(['match','attention'].includes(r.status))first.set(r.run,r)
    }
    for(const r of latest.values()){
      if(first.get(r.run)?.files.some(f=>!r.files.some(g=>f.path===g.path&&f.sha256===g.sha256))){
        r.status='conflict'
        r.notes.push('证据文件与首次一致记录的 SHA-256 不同，需复核版本。')
      }
    }
    return Object.fromEntries(latest)
  },true)
}
