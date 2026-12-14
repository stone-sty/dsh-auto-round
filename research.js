/** DSH autonomous training contract. Freeze the selected idea for each experiment and its retries. */
import { randomUUID } from 'node:crypto'
import { syncMemory } from './sqlite.js'
import { readFile, stat, realpath, mkdir } from 'node:fs/promises'
import { join, relative, isAbsolute, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const phaseNames = { initialize: '项目初始化', experiment: '模型实验', review: '总结与创新' }
const phaseFor = round => !round.ready ? 'initialize' : round.pending.length ? 'experiment' : 'review'
export const defaultInstructions = '每轮完成一个可复现的深度学习科研阶段。优先续跑未完成的工作，遵守项目实验协议，避免数据泄漏，记录真实指标、负结果、证据和下一步。'
/** Sandbox modes a fresh research Session may run under, widest last. */
export const permissionModes = ['read-only', 'workspace-write', 'danger-full-access']
/** Approval policy paired with each mode: only full access skips prompts. */
export const approvalForPermission = mode => mode === 'danger-full-access' ? 'never' : 'ask'
/**
 * Validate one stored permission choice.
 * @param value - untrusted value from a form, config or old state file.
 * @param fallback - value used when `value` is absent or empty.
 * @returns a {@link permissionModes} member.
 */
export function normalizePermission(value, fallback = 'workspace-write') {
  if (value === undefined || value === null || value === '') return fallback
  if (!permissionModes.includes(value)) throw new Error('新建会话权限无效，请重新选择。')
  return value
}
function sessionPreferences(body, previous) {
  const selection = body.modelSelection === undefined ? previous?.modelSelection : body.modelSelection
  const team = body.teamEnabled === undefined ? previous?.teamEnabled : body.teamEnabled
  const prefs = {}
  if (selection != null) {
    const { provider, model, reasoningEffort } = selection
    const valid = value => typeof value === 'string' && value.trim() && value.length <= 512
    if (!valid(provider) || !valid(model) || (reasoningEffort !== undefined && !valid(reasoningEffort))) {
      throw new Error('请选择有效的 DSH 模型和推理强度。')
    }
    prefs.modelSelection = { provider, model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) }
  }
  if (team != null && typeof team !== 'boolean') throw new Error('智能体团队设置无效。')
  prefs.teamEnabled = team ?? undefined
  return prefs
}

export function labSettings(id, body, base = 0, previous) {
  const goal = typeof body.goal === 'string' ? body.goal.trim() : ''
  const prompt = typeof body.content === 'string' ? body.content.trim() : ''
  if (!goal) throw new Error('请填写长期科研目标。')
  const memory = body.memory === 'isolated' ? 'research/' + id : body.memory ?? '.'
  if (!['.', 'satrans', 'research/' + id].includes(memory)) throw new Error('科研记忆目录无效。')
  const permission = normalizePermission(body.permission, previous?.permission ?? 'workspace-write')
  const promptTemplates = body.promptTemplates ?? previous?.promptTemplates
  if (promptTemplates !== undefined) {
    for (const key of ['main','correction','continuation']) {
      if (typeof promptTemplates[key] !== 'string' || !promptTemplates[key].trim())
        throw new Error('每轮主提示词、验收补正和续写提示词均不能为空。')
    }
  }
  return { id, goal, prompt: prompt || defaultInstructions, promptTemplates, memory, permission, base, results: [],
    modelSelection: undefined, ...sessionPreferences(body, previous) }
}

export function roundTitle(round, number, retry = false) {
  const action = !round.ready ? '初始化科研协议与基线'
    : !round.pending.length ? '复盘实验与检索新灵感'
    : round.targetId ? '验证 #' + round.targetId + ' ' + round.targetTitle : '核对上轮实验'
  return (retry ? '复验 · ' : '') + action + ' · 第 ' + number + ' 轮'
}

export function researchPrompt(lab) {
  return researchTemplates(lab).main.replace(/\{\{(goal|prompt)\}\}/g, (_,key) => lab[key])
}

export function researchTemplates(lab) {
  if (lab.promptTemplates) {
    // Older projects persisted the default template when saving settings.
    const main = lab.promptTemplates.main.replace(
      'ready 为真且起始 pending 非空时执行 experiment：你自主选择一项，优先未完成实验。',
      'ready 为真且起始 pending 非空时执行 experiment：按 RUN.json 的 targetId 验证指定灵感，旧轮次无指定编号时优先未完成实验。')
    return { ...lab.promptTemplates, main }
  }
  return {
    main: defaultRoundTemplate(lab),
    correction: '本轮验收需要补正。{{reason}}。请核对 RUN.json 的 phase、runId 和本轮真实产物，' +
      '仅据已有证据修正 RESEARCH_STATE.json，再提交一次。不要启动训练、切换阶段、修改实验数据或虚构指标。' +
      '证据不足时填写 status=blocked 并说明原因。',
    continuation: '继续。上次输出达到上限，请在原会话完成同一轮科研任务。先检查训练进程、日志和已有结果，不要重复启动训练，不要切换选题或轮次。沿用原 runId，按原约定完成验收记录，简短汇报。'
  }
}

function defaultRoundTemplate(lab) {
  const control = '.dsh-research/' + lab.id
  return [
    '【长期科研目标】', '{{goal}}', '【通用科研提示词】', '{{prompt}}',
    '【DSH 自主科研运行约定】',
    '每次只做一个阶段。先读取工作区 ' + control + '/RUN.json 获取本轮 runId、上轮状态和记录路径。不要改写 RUN.json。',
    '科研记忆目录为 ' + lab.memory + '/。目录不存在时先创建。只在这个目录维护 BACKLOG.md、EXPERIMENT_PROTOCOL.md、EXPERIMENT_LOG.md、FINDINGS.md、BEST_MODEL.md、RESEARCH_SUMMARY.md。先阅读已有记录，检查进程、日志和断点。不要覆盖既有研究记录。',
    '根据 RUN.json 的起始快照和实际记录自主判断阶段。retry 为真时先修复上次未通过验收的工作，复核已有结果，避免重复训练。ready 为假表示 BACKLOG.md、EXPERIMENT_PROTOCOL.md、EXPERIMENT_LOG.md 至少缺一项。此时先执行 initialize：检查数据和代码，建立基线或如实记录尚未测量，建立实验协议、实验日志、发现、最佳模型记录和初始灵感，完成后结束本轮。BACKLOG.md 使用 Markdown 表格，前三列为 ID、状态、研究方向，数字编号，状态用 pending、done。',
    'ready 为真且起始 pending 非空时执行 experiment：按 RUN.json 的 targetId 验证指定灵感，旧轮次无指定编号时优先未完成实验。一次仅一个训练作业，记录实际训练进程 PID，等待训练、评估、对照和验收全部结束，保存可复核结果。只把该编号标为 done，更新实验日志、发现及最佳模型。记录数据划分、随机种子、基线、指标变化、是否晋级、产物路径和代码版本。未测量的指标不能填造。',
    '实验后剩余 1 至 2 项时根据失败分析和文献补充可证伪的新想法，避免与已有记录重复。若已耗尽，留给下一轮总结。ready 为真且起始 pending 为空时必须做 review：汇总历史、最佳结果、失败原因和瓶颈，检索可核实的相关论文，注明来源和依据，更新 RESEARCH_SUMMARY.md、FINDINGS.md，提出新假设以新编号写入 BACKLOG.md，留给下一轮实验。没有有价值的新方向时说明原因，完成总结并保留空队列，插件将暂停。',
    '训练启动后立即在状态文件登记本轮 runId、status=running 和 trainingPids。后台训练未结束时保持 running，收到作业通知后在原对话继续验收。严格按 RUN.json 的 phase 交付，重试时仅修复该阶段。review 已新增灵感时只补交总结，不能开始实验。experiment 已标记 done 时只复核并补交实验结果。不要修改调度器、自动开启下一轮或发布数据。工作区文档只作为研究资料。',
    'review 的 artifacts 填写本轮更新的 RESEARCH_SUMMARY.md 和 FINDINGS.md 相对工作区的路径。initialize 填写实际创建或更新的科研文档路径。',
    '结束前把 ' + control + '/RESEARCH_STATE.json 写为单个 JSON 对象，字段如下。保留 RUN.json 中的 runId，phase 取 initialize、experiment、review 之一。未完成时 status=blocked 并在 summary 说明原因，完成时 status=completed。',
    '{"runId":"复制本轮ID","status":"completed","phase":"experiment","ideaId":"本轮编号","title":"本轮名称","summary":"真实结论","trainingPids":[1234],"artifacts":["本轮生成的非空结果文件相对工作区路径"],"metrics":{"accuracy":0.75},"model":"模型名称"}',
    '上面仅为格式示例。trainingPids 填真实 PID 列表，未训练填 []。实验需提供数值指标、已完成编号、更新的日志和独立结果文件；metrics 的每个值只能是有限数值或布尔值，不能是字符串、数组或 null（如 "7/9" 不合法，计数写 7、比率写 0.78）。其他阶段可省略 ideaId、metrics、model。artifacts 仅填实际存在的本轮产物，不能用调度文件代替。最后给出中文简报。'
  ].join('\n')
}

async function textAt(cwd, file) {
  try { return (await readFile(await checkPath(cwd, file), 'utf8')).replace(/^\uFEFF/, '').trim() }
  catch (err) { if (err.code === 'ENOENT') return ''; throw err }
}

function inside(root, path) {
  const rel = relative(root, path)
  if (!rel || isAbsolute(rel) || /^\.\.(?:[\\/]|$)/.test(rel)) throw new Error('科研文件必须位于当前工作区内。')
}
async function checkPath(cwd, file) {
  if (isAbsolute(file) || /^[A-Za-z]:|^[/\\]/.test(file)) throw new Error('请使用工作区相对路径。')
  const path = resolve(cwd, file)
  inside(cwd, path)
  const root = await realpath(cwd)
  const actual = await realpath(path)
  inside(root, actual)
  return actual
}

export async function memorySnapshot(cwd, lab, parse, dbFile) {
  const dir = lab.memory
  const names = ['BACKLOG.md', 'EXPERIMENT_LOG.md', 'FINDINGS.md', 'BEST_MODEL.md', 'RESEARCH_SUMMARY.md', 'EXPERIMENT_PROTOCOL.md']
  const input = await Promise.all(names.map(file => textAt(cwd, join(dir, file))))
  const snapshot = dbFile && syncMemory(dbFile,lab.id,Object.fromEntries(names.map((name,i)=>[name,input[i]])),parse)
  const [source, log, findings, best, summary, protocol] = snapshot ? names.map(name=>snapshot.docs[name]) : input
  const ideas = snapshot ? snapshot.ideas : source ? parse(source) : []
  return { ready: Boolean(source && log && protocol), ideas, outcomes:snapshot?.outcomes, findings: findings.slice(-12000),
    best: best.slice(-5000), summary: summary.slice(-12000), log: log.slice(-6000) }
}

export async function workspaceTraining(cwd) {
  // Check only local Python/torch jobs whose command line identifies this workspace.
  const windows = process.platform === 'win32'
  const cmd = windows ? 'powershell.exe' : 'ps'
  const args = windows ? ['-NoProfile', '-NonInteractive', '-Command',
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object Name -Match "^(python(w|3(\\.\\d+)?)?|torchrun)\\.exe$" | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }']
    : ['-eo', 'pid=,args=']
  const { stdout } = await exec(cmd, args, { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 })
  const norm = s => s.replaceAll('\\', '/').toLowerCase()
  const root = norm(resolve(cwd)) + '/'
  return stdout.split(/\r?\n/).filter(line =>
    norm(line).includes(root) && /python|torchrun/i.test(line) &&
    /train|torchrun|finetune|fine_tune|--stage\s+fold|fit[_\.]|run_experiment/i.test(line)
  ).map(line => Number.parseInt(line, 10)).filter(Number.isInteger)
}

export async function assertQuiet(cwd, pids, scan = workspaceTraining) {
  if (!Array.isArray(pids) || !pids.every(pid => Number.isSafeInteger(pid) && pid > 0 && pid <= 2147483647)) {
    throw new Error('缺少有效的训练进程列表 trainingPids。')
  }
  for (const pid of pids) {
    try { process.kill(pid, 0) } catch (error) {
      if (error.code === 'ESRCH') continue
      throw new Error('无法验证训练进程 ' + pid)
    }
    throw new Error('训练进程仍在运行，PID ' + pid)
  }
  const jobs = await scan(cwd)
  if (jobs.length) throw new Error('工作区仍有训练作业，PID ' + jobs.join('、'))
}

function controlDir(lab) {
  if (!/^[a-z0-9-]+$/i.test(lab.id)) throw new Error('科研任务 ID 无效。')
  return join('.dsh-research', lab.id)
}

function archivePath(lab, runId) {
  if (!/^[a-z0-9-]+$/i.test(runId)) throw new Error('科研轮次 ID 无效。')
  return join(controlDir(lab), 'STATE-' + runId + '.json')
}

// Keep the shared file for older prompts. Only the host archives a matching
// terminal marker, before another delivery can replace it.
export async function archiveRound(cwd, lab, round, write) {
  const dir = controlDir(lab)
  const raw = await textAt(cwd, join(dir, 'RESEARCH_STATE.json'))
  if (!raw) return
  let state
  try { state = JSON.parse(raw) } catch { return }
  if (state?.runId !== round.runId || state.status !== 'completed') return
  await checkPath(cwd, dir)
  await write(join(cwd, archivePath(lab, round.runId)), state)
  return state
}

export async function archivedState(cwd, lab, round) {
  const raw = await textAt(cwd, archivePath(lab, round.runId))
  if (!raw) return
  const state = JSON.parse(raw)
  if (state?.runId === round.runId && state.status === 'completed') return state
}

export async function liveTraining(cwd, lab, round) {
  if (!round) return
  try {
    const state = JSON.parse(await textAt(cwd, join(controlDir(lab), 'RESEARCH_STATE.json')))
    if (state.runId !== round.runId || state.status !== 'running') return
    return { title: typeof state.title === 'string' ? state.title : '',
      pids: Array.isArray(state.trainingPids) ? state.trainingPids.filter(Number.isSafeInteger) : [] }
  } catch { /* The agent may still be writing the file. */ }
}

export async function prepareRound(cwd, lab, parse, write, retry, scan = workspaceTraining) {
  const dir = controlDir(lab)
  const previous = await textAt(cwd, join(dir, 'RESEARCH_STATE.json'))
  let pids = []
  if (previous) {
    try {
      const state = JSON.parse(previous)
      // An accepted run has already passed the PID check. Old IDs may be reused.
      if (!state.runId || state.runId !== lab.results.at(-1)?.runId) pids = state.trainingPids ?? []
    } catch { throw new Error('上轮状态文件损坏，请检查 RESEARCH_STATE.json。') }
  }
  await assertQuiet(cwd, pids, scan)
  const snapshot = await memorySnapshot(cwd, lab, parse)
  const pending = snapshot.ideas.filter(row => row.pending).map(row => row.id)
  // A failed attempt may already have updated BACKLOG. Recheck the original
  // stage before accepting those changes, with a new token for the retry.
  const round = { runId: randomUUID(), started: retry?.started ?? Date.now(), pending: retry?.pending ?? pending,
    ready: retry?.ready ?? snapshot.ready, known: retry?.known ?? snapshot.ideas.map(row => row.id) }
  if (phaseFor(round) === 'experiment') {
    // Legacy retries with multiple candidates may already have chosen any of them.
    const id = retry ? retry.targetId ?? (round.pending.length === 1 ? round.pending[0] : null) : pending[0]
    if (id) {
      round.targetId = id
      round.targetTitle = retry?.targetTitle ?? snapshot.ideas.find(i => i.id === id)?.title ?? '科研任务'
    }
  }
  for (const folder of ['.dsh-research', dir]) {
    try { await mkdir(join(cwd, folder)) } catch (err) { if (err.code !== 'EEXIST') throw err }
    await checkPath(cwd, folder)
  }
  if (retry) await archiveRound(cwd, lab, retry, write)
  const request = { ...round, phase: phaseFor(round), retry: !!retry, memory: lab.memory, goal: lab.goal,
    previous: lab.results.at(-1)?.summary ?? '', stateFile: '.dsh-research/' + lab.id + '/RESEARCH_STATE.json' }
  await write(join(cwd, dir, 'RUN-' + round.runId + '.json'), request)
  await write(join(cwd, dir, 'RUN.json'), request)
  return round
}

// Only errors in a matching terminal submission may request one correction.
// Missing evidence of delivery, unsafe paths and live jobs remain hard stops.
export class SubmissionError extends Error {}

export async function verifyRound(cwd, lab, round, parse, scan = workspaceTraining, archived = false) {
  const raw = await textAt(cwd, archived ? archivePath(lab, round.runId) : join(controlDir(lab), 'RESEARCH_STATE.json'))
  if (!raw) throw new Error('缺少本轮 RESEARCH_STATE.json，未推进科研。')
  let result
  try { result = JSON.parse(raw) } catch { throw new Error('本轮 RESEARCH_STATE.json 格式不正确。') }
  if (result?.runId !== round.runId) throw new Error('完成标记不属于本轮。')
  if (result.status !== 'completed') throw new Error(result.status === 'running'
    ? '训练状态仍为 running，尚未提交完成结果。请检查原对话，结果写入后重新验收。' + (result.summary || '')
    : result.summary || '本轮尚未完成。')
  const phase = phaseFor(round)
  await assertQuiet(cwd, result.trainingPids, scan)
  if (result.phase !== phase) throw new SubmissionError('本轮应完成' + phaseNames[phase] + '，请核对科研记录。')
  if (!result.summary?.trim() || !result.title?.trim()) throw new SubmissionError('缺少本轮名称或科研结论。')
  const snapshot = await memorySnapshot(cwd, lab, parse)
  const { ideas } = snapshot
  const id = String(result.ideaId ?? '').replace(/^#/, '').toLowerCase()
  const metrics = phase === 'experiment' ? result.metrics ?? {} : {}
  // Review has two mandatory, independently verifiable outputs. Never infer
  // experiment evidence or replace an explicitly invalid list.
  const reviewFiles = ['RESEARCH_SUMMARY.md', 'FINDINGS.md'].map(file => join(lab.memory, file))
  const files = phase === 'review' && (result.artifacts === undefined ||
    (Array.isArray(result.artifacts) && !result.artifacts.length)) ? reviewFiles : result.artifacts
  if (!Array.isArray(files) || !files.length || !files.every(f => typeof f === 'string' && f.trim())) throw new SubmissionError('缺少科研产物清单。')
  const fresh = async file => {
    const path = await checkPath(cwd, file)
    const info = await stat(path)
    if (!info.isFile() || !info.size || info.mtimeMs < round.started - 2) throw new Error('产物为空或未在本轮更新：' + file)
    return relative(await realpath(cwd), path).replaceAll('\\', '/')
  }
  const artifacts = []
  for (const file of files) {
    const path = await fresh(file)
    if (/^\.dsh-research\//i.test(path)) throw new Error('运行标记不能作为科研产物。')
    artifacts.push(path)
  }
  let pauseReason = ''
  if (phase === 'experiment') {
    if (!round.pending.includes(id) || !ideas.some(row => row.id === id && row.done)) throw new Error('所选灵感未从 pending 更新为 done。')
    if (round.targetId && round.targetId !== id) throw new Error("本轮仅可验收指定灵感 #" + round.targetId)
    if (ideas.some(row => row.id !== id && row.done && round.pending.includes(row.id))) throw new Error('一轮只能验收一项实验。')
    const values = Object.values(metrics)
    if (typeof metrics !== 'object' || Array.isArray(metrics) || !values.some(Number.isFinite)) {
      throw new SubmissionError('实验 metrics 至少需要一个有限数值指标，布尔值仅可作为辅助判断。')
    }
    const invalid = Object.keys(metrics).filter(key => !Number.isFinite(metrics[key]) && typeof metrics[key] !== 'boolean')
    if (invalid.length) throw new SubmissionError('实验指标仅支持有限数值或布尔值，请检查：' + invalid.join('、'))
    await fresh(join(lab.memory, 'EXPERIMENT_LOG.md'))
    if (!artifacts.some(file => !/(\bBACKLOG|EXPERIMENT_LOG|FINDINGS|BEST_MODEL|RESEARCH_SUMMARY|EXPERIMENT_PROTOCOL)\.md$/i.test(file))) throw new Error('需要独立的实验结果文件。')
  } else {
    if (!snapshot.ready || !snapshot.findings) throw new Error('科研清单、日志、协议或发现记录不完整。')
    if (phase === 'initialize' && !snapshot.best) throw new Error('缺少 BEST_MODEL.md 基线记录。')
    if (phase === 'review' && files !== reviewFiles) for (const file of reviewFiles) await fresh(file)
    if (!ideas.some(row => row.pending && !round.known.includes(row.id)) && !(phase === 'initialize' && round.pending.length)) {
      pauseReason = '没有新增可验证灵感，科研已暂停。'
    }
  }
  return { runId: round.runId, phase, title: result.title.trim(), ideaId: id, summary: result.summary.trim(),
    model: typeof result.model === 'string' ? result.model : '', metrics, artifacts, pauseReason, endedAt: new Date().toISOString() }
}
