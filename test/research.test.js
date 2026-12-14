import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm, mkdir, symlink, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseIdeas } from '../index.js'
import { roundTitle, labSettings, normalizePermission, prepareRound, liveTraining, verifyRound } from '../research.js'

const backlog = '| ID | 状态 | 方向 |\n|---|---|---|\n| 3 | pending | A |\n| 8 | pending | B |'
const quiet = async () => []
const writeJSON = (path, obj) => writeFile(path, JSON.stringify(obj))

test('permission choices default to workspace-write and reject unknown modes', () => {
  assert.equal(labSettings('p', { goal: 'g' }).permission, 'workspace-write')
  assert.equal(labSettings('p', { goal: 'g', permission: 'read-only' }).permission, 'read-only')
  // An edit without the field keeps the stored choice.
  assert.equal(labSettings('p', { goal: 'g' }, 0, { permission: 'danger-full-access' }).permission, 'danger-full-access')
  assert.throws(() => normalizePermission('root'), /权限无效/)
  assert.equal(normalizePermission('', ''), '')
})

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lab-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cwd = join(dir, 'work')
  await mkdir(join(cwd, 'satrans'), { recursive: true })
  const lab = labSettings('test', { goal:'模型训练', memory:'satrans' })
  const control = join(cwd, '.dsh-research', lab.id)
  const path = name => join(cwd, 'satrans', name)
  const save = (name, content) => writeFile(path(name), content)
  const prepare = (retry, scan = quiet) => prepareRound(cwd, lab, parseIdeas, writeJSON, retry, scan)
  await save('BACKLOG.md', backlog)
  await save('EXPERIMENT_LOG.md', '旧实验')
  await save('EXPERIMENT_PROTOCOL.md', '协议')
  return { dir, cwd, lab, control, path, save, prepare }
}

test('reject active jobs, stale tokens, missing evidence, old or escaped files and multiple ideas', async t => {
  const { cwd, lab, control, save, path, prepare } = await fixture(t)
  await assert.rejects(prepare(null, async () => [33]), /33/)
  const round = await prepare()
  const marker = join(control, 'RESEARCH_STATE.json')
  const good = { runId: round.runId, status:'completed', phase:'experiment', ideaId:'#3',
    title:'方向 A', summary:'已验证', trainingPids:[], artifacts:['satrans/result.json'], metrics:{score:0} }
  const verify = async (patch, scan = quiet) => {
    await writeJSON(marker, { ...good, ...patch })
    return verifyRound(cwd, lab, round, parseIdeas, scan)
  }
  await assert.rejects(verifyRound(cwd, lab, round, parseIdeas, quiet), /缺少本轮/)
  await assert.rejects(verify({status:'running',trainingPids:[process.pid]}), /已验证/)
  assert.deepEqual((await liveTraining(cwd,lab,round)).pids, [process.pid])
  await assert.rejects(prepare(), /训练进程仍在运行/)
  await assert.rejects(verify({ trainingPids:[process.pid] }), /训练进程仍在运行/)
  await assert.rejects(verify({}, async () => [42]), /42/)
  await assert.rejects(verify({artifacts:[]}), /产物清单/)
  await assert.rejects(verify({artifacts:['../outside']}), /工作区/)
  await assert.rejects(verify({artifacts:['.dsh-research/test/RUN.json']}), /运行标记/)
  await save('result.json','{}')
  await utimes(path('result.json'), 1, 1)
  await assert.rejects(verify({}), /未在本轮更新/)
  await save('result.json','{"score":0}')
  await assert.rejects(verify({}), /pending/)
  await save('BACKLOG.md', backlog.replaceAll('pending','done'))
  await assert.rejects(verify({}), /一项实验/)
  await save('BACKLOG.md', backlog.replace('3 | pending','3 | done'))
  await save('EXPERIMENT_LOG.md','实验 A')
  await assert.rejects(verify({metrics:{ score:'0.1' }}), /数值指标/)
  for (const metrics of [{}, {gate:false}, [1,true], null]) {
    await assert.rejects(verify({metrics}), /数值指标/)
  }
  for (const extra of [null, 'true', [1], {score:1}]) {
    await assert.rejects(verify({metrics:{score:1,extra}}), /请检查：extra/)
  }
  const mixed = {score:0, gate_a_pass:true, gate_b_pass:false}
  assert.deepEqual((await verify({metrics:mixed})).metrics, mixed)
  await assert.rejects(verify({artifacts:['satrans/EXPERIMENT_LOG.md']}), /独立/)
  const retry = await prepare(round)
  assert.deepEqual(retry.pending, ['3','8'])
  assert.notEqual(round.runId, retry.runId)
  assert.equal(JSON.parse(await readFile(join(control,'RUN.json'))).retry, true)
  await assert.rejects(verifyRound(cwd, lab, retry, parseIdeas, quiet), /不属于本轮/)
  await writeJSON(marker, { ...good, runId:retry.runId })
  const result = await verifyRound(cwd, lab, retry, parseIdeas, quiet)
  assert.equal(result.ideaId,'3')
  assert.equal(result.metrics.score,0)
})

test('control directory cannot escape the workspace via a symlink or junction', async t => {
  const { cwd, dir, prepare } = await fixture(t)
  await symlink(dir, join(cwd, '.dsh-research'), 'junction')
  await assert.rejects(prepare(), /工作区/)
  await assert.rejects(readFile(join(dir,'test','RUN.json')), {code: 'ENOENT'})
})

test('review infers only fresh required documents and keeps its phase across retries', async t => {
  const { cwd, lab, control, save, path, prepare } = await fixture(t)
  await save('BACKLOG.md', backlog.replaceAll('pending', 'done'))
  const round = await prepare()
  const verify = async patch => {
    await writeJSON(join(control, 'RESEARCH_STATE.json'), { runId: round.runId, phase:'review',
      status:'completed', title:'总结', summary:'新方向', trainingPids:[], ...patch })
    return verifyRound(cwd, lab, round, parseIdeas, quiet)
  }
  await save('BACKLOG.md', backlog + '\n| 12 | pending | C |')
  await save('FINDINGS.md', 'findings')
  await save('RESEARCH_SUMMARY.md', 'old')
  await utimes(path('RESEARCH_SUMMARY.md'), 1, 1)
  await assert.rejects(verify({ artifacts:[] }), /未在本轮更新/)
  await save('RESEARCH_SUMMARY.md', 'new')
  await assert.rejects(verify({ artifacts:['../outside'] }), /工作区/)
  await assert.rejects(verify({ artifacts:'not an array' }), /产物清单/)
  assert.deepEqual((await verify({})).artifacts, ['satrans/RESEARCH_SUMMARY.md','satrans/FINDINGS.md'])
  await prepare(round)
  const request = JSON.parse(await readFile(join(control,'RUN.json')))
  assert.equal(request.phase, 'review')
  assert.equal(request.retry, true)
  assert.deepEqual(request.pending, [])
})

test('priority drives the session title, RUN and retries', async t => {
  const {save,prepare,control}=await fixture(t)
  await save('BACKLOG.md', backlog.split('| 3 |')[0] +
    '| 52 | pending（优先级 3） | SAM |\n| 54 | pending（优先级 2） | 协方差 |\n| 53 | pending（优先级 1） | 梯度冲突 |')
  const round=await prepare()
  assert.deepEqual(round.pending,['53','54','52'])
  assert.equal(JSON.parse(await readFile(join(control,'RUN.json'))).targetId,'53')
  assert.equal(roundTitle(round,30),'验证 #53 梯度冲突 · 第 30 轮')
  await save('BACKLOG.md',backlog)
  assert.equal(roundTitle(await prepare(round),30,true),'复验 · 验证 #53 梯度冲突 · 第 30 轮')
  assert.match(roundTitle({ready:true,pending:[]},31),/复盘/)
  assert.match(roundTitle({ready:false,pending:[]},1),/初始化/)
})
