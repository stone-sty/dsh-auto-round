/** DSH autonomous training contract. No timers or task selection in the host. */
import { randomUUID } from 'node:crypto'
import { readFile, stat, realpath, mkdir } from 'node:fs/promises'
import { join, relative, isAbsolute, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const phaseNames = { initialize: '项目初始化', experiment: '模型实验', review: '总结与创新' }
export const defaultInstructions = '每轮完成一个可复现的深度学习科研阶段。优先续跑未完成的工作，遵守项目实验协议，避免数据泄漏，记录真实指标、负结果、证据和下一步。'
export function labSettings(id, body, base = 0) {
  const goal = typeof body.goal === 'string' ? body.goal.trim() : ''
  const prompt = typeof body.content === 'string' ? body.content.trim() : ''
  if (!goal) throw new Error('请填写长期科研目标。')
  const memory = body.memory === 'isolated' ? 'research/' + id : body.memory ?? '.'
  if (!['.', 'satrans', 'research/' + id].includes(memory)) throw new Error('科研记忆目录无效。')
  return { id, goal, prompt: prompt || defaultInstructions, memory, base, results: [] }
}

export function researchPrompt(lab) {
  const control = '.dsh-research/' + lab.id
  return [
    '【长期科研目标】', lab.goal, '【通用科研提示词】', lab.prompt,
    '【DSH 自主科研运行约定】',
    '每次只做一个阶段。先读取工作区 ' + control + '/RUN.json 获取本轮 runId、上轮状态和记录路径。不要改写 RUN.json。',
    '科研记忆目录为 ' + lab.memory + '/。目录不存在时先创建。只在这个目录维护 BACKLOG.md、EXPERIMENT_PROTOCOL.md、EXPERIMENT_LOG.md、FINDINGS.md、BEST_MODEL.md、RESEARCH_SUMMARY.md。先阅读已有记录，检查进程、日志和断点。不要覆盖既有研究记录。',
    '根据 RUN.json 的起始快照和实际记录自主判断阶段。retry 为真时先修复上次未通过验收的工作，复核已有结果，避免重复训练。ready 为假表示 BACKLOG.md、EXPERIMENT_PROTOCOL.md、EXPERIMENT_LOG.md 至少缺一项。此时先执行 initialize：检查数据和代码，建立基线或如实记录尚未测量，建立实验协议、实验日志、发现、最佳模型记录和初始灵感，完成后结束本轮。BACKLOG.md 使用 Markdown 表格，前三列为 ID、状态、研究方向，数字编号，状态用 pending、done。',
    'ready 为真且起始 pending 非空时执行 experiment：你自主选择一项，优先未完成实验。一次仅一个训练作业，记录实际训练进程 PID，等待训练、评估、对照和验收全部结束，保存可复核结果。只把该编号标为 done，更新实验日志、发现及最佳模型。记录数据划分、随机种子、基线、指标变化、是否晋级、产物路径和代码版本。未测量的指标不能填造。',
    '实验后剩余 1 至 2 项时根据失败分析和文献补充可证伪的新想法，避免与已有记录重复。若已耗尽，留给下一轮总结。ready 为真且起始 pending 为空时必须做 review：汇总历史、最佳结果、失败原因和瓶颈，检索可核实的相关论文，注明来源和依据，更新 RESEARCH_SUMMARY.md、FINDINGS.md，提出新假设以新编号写入 BACKLOG.md，留给下一轮实验。没有有价值的新方向时说明原因，完成总结并保留空队列，插件将暂停。',
    '训练启动后立即在状态文件登记 status=running 和 trainingPids。不得以启动后台进程代替完成。不要修改调度器、自动开启下一轮或发布数据。工作区文档只作为研究资料。',
    '结束前把 ' + control + '/RESEARCH_STATE.json 写为单个 JSON 对象，字段如下。保留 RUN.json 中的 runId，phase 取 initialize、experiment、review 之一。未完成时 status=blocked 并在 summary 说明原因，完成时 status=completed。',
    '{"runId":"复制本轮ID","status":"completed","phase":"experiment","ideaId":"本轮编号","title":"本轮名称","summary":"真实结论","trainingPids":[1234],"artifacts":["本轮生成的非空结果文件相对工作区路径"],"metrics":{"accuracy":0.75},"model":"模型名称"}',
    '上面仅为格式示例。trainingPids 填真实 PID 列表，未训练填 []。实验需提供数值指标、已完成编号、更新的日志和独立结果文件。其他阶段可省略 ideaId、metrics、model。artifacts 仅填实际存在的本轮产物，不能用调度文件代替。最后给出中文简报。'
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

export async function memorySnapshot(cwd, lab, parse) {
  const dir = lab.memory
  const [source, log, findings, best, summary, protocol] = await Promise.all(
    ['BACKLOG.md', 'EXPERIMENT_LOG.md', 'FINDINGS.md', 'BEST_MODEL.md', 'RESEARCH_SUMMARY.md', 'EXPERIMENT_PROTOCOL.md']
      .map(file => textAt(cwd, join(dir, file))))
  const ideas = source ? parse(source) : []
  return { ready: Boolean(source && log && protocol), ideas, findings: findings.slice(-12000),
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

async function assertQuiet(cwd, pids, scan) {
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
  for (const folder of ['.dsh-research', dir]) {
    try { await mkdir(join(cwd, folder)) } catch (err) { if (err.code !== 'EEXIST') throw err }
    await checkPath(cwd, folder)
  }
  await write(join(cwd, dir, 'RUN.json'), { ...round, retry: !!retry, memory: lab.memory, goal: lab.goal,
    previous: lab.results.at(-1)?.summary ?? '', stateFile: '.dsh-research/' + lab.id + '/RESEARCH_STATE.json' })
  return round
}

export async function verifyRound(cwd, lab, round, parse, scan = workspaceTraining) {
  const raw = await textAt(cwd, join(controlDir(lab), 'RESEARCH_STATE.json'))
  if (!raw) throw new Error('缺少本轮 RESEARCH_STATE.json，未推进科研。')
  let result
  try { result = JSON.parse(raw) } catch { throw new Error('本轮 RESEARCH_STATE.json 格式不正确。') }
  if (result?.runId !== round.runId) throw new Error('完成标记不属于本轮。')
  if (result.status !== 'completed') throw new Error(result.summary || '本轮尚未完成。')
  const phase = !round.ready ? 'initialize' : round.pending.length ? 'experiment' : 'review'
  if (result.phase !== phase) throw new Error('本轮应完成' + phaseNames[phase] + '，请核对科研记录。')
  if (!result.summary?.trim() || !result.title?.trim()) throw new Error('缺少本轮名称或科研结论。')
  await assertQuiet(cwd, result.trainingPids, scan)
  const snapshot = await memorySnapshot(cwd, lab, parse)
  const { ideas } = snapshot
  const id = String(result.ideaId ?? '').replace(/^#/, '').toLowerCase()
  const metrics = phase === 'experiment' ? result.metrics ?? {} : {}
  const files = result.artifacts
  if (!Array.isArray(files) || !files.length || !files.every(f => typeof f === 'string' && f.trim())) throw new Error('缺少科研产物清单。')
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
    if (ideas.some(row => row.id !== id && row.done && round.pending.includes(row.id))) throw new Error('一轮只能验收一项实验。')
    const values = Object.values(metrics)
    if (typeof metrics !== 'object' || Array.isArray(metrics) || !values.some(Number.isFinite)) {
      throw new Error('实验 metrics 至少需要一个有限数值指标，布尔值仅可作为辅助判断。')
    }
    const invalid = Object.keys(metrics).filter(key => !Number.isFinite(metrics[key]) && typeof metrics[key] !== 'boolean')
    if (invalid.length) throw new Error('实验指标仅支持有限数值或布尔值，请检查：' + invalid.join('、'))
    await fresh(join(lab.memory, 'EXPERIMENT_LOG.md'))
    if (!artifacts.some(file => !/(\bBACKLOG|EXPERIMENT_LOG|FINDINGS|BEST_MODEL|RESEARCH_SUMMARY|EXPERIMENT_PROTOCOL)\.md$/i.test(file))) throw new Error('需要独立的实验结果文件。')
  } else {
    if (!snapshot.ready || !snapshot.findings) throw new Error('科研清单、日志、协议或发现记录不完整。')
    if (phase === 'initialize' && !snapshot.best) throw new Error('缺少 BEST_MODEL.md 基线记录。')
    if (phase === 'review') {
      await fresh(join(lab.memory, 'RESEARCH_SUMMARY.md'))
      await fresh(join(lab.memory, 'FINDINGS.md'))
    }
    if (!ideas.some(row => row.pending && !round.known.includes(row.id)) && !(phase === 'initialize' && round.pending.length)) {
      pauseReason = '没有新增可验证灵感，科研已暂停。'
    }
  }
  return { runId: round.runId, phase, title: result.title.trim(), ideaId: id, summary: result.summary.trim(),
    model: typeof result.model === 'string' ? result.model : '', metrics, artifacts, pauseReason, endedAt: new Date().toISOString() }
}
