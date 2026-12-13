/**
 * auto-round — event-driven "next task starts when the previous one ends" runner,
 * with an optional HTTP surface for the UI panel.
 *
 * Two session modes:
 *
 * - `same` (legacy behavior): watches each live Agent; when an Agent
 *   reaches whole-agent idle after a turn that actually completed, it takes the
 *   next task from a durable, ordered queue and queues it as one user-role
 *   follow-up turn in that same Session. The queue is finite, so the loop always
 *   terminates.
 *
 * - `new`: the queue advances through FRESH Sessions, one per task, mirroring the
 *   Schedule service's `new` target delivery (reserve a session id, create the
 *   Session with the configured cwd/preset through `ctx.sessionController`,
 *   resolve its live Agent, deliver the task as a follow-up). When the delivering
 *   Agent goes idle after a completed turn, the next task is delivered to a new
 *   Session. In autonomous research mode the same prompt is used every time.
 *   The agent selects an experiment or reviews the work when the backlog is empty.
 *   Only verified results advance the chain. The panel starts research explicitly.
 *
 * HTTP surface (when `ctx.connection` is composed and `httpApi` is not disabled):
 * the plugin mirrors the queue, state, and chain status into a small JSON file
 * and serves it over `GET /api/auto-round/state`, accepting task adds through
 * `POST /api/auto-round/tasks`. The UI panel reads and writes through these
 * routes; the queue file remains the source of truth for the runner.
 *
 * host.js binds DSH session activation, workspace membership and the
 * auto_round storage domain. JSON queues remain readable by existing tools.
 *
 * `Config` is built from `@deepseek-ai/schemastery`, which is what lets the
 * Plugins page render an editable form. That import is deliberately GUARDED:
 * the runtime module interceptor only applies to modules under the profiles tree
 * or a linked root, so a plugin mounted by an absolute path from outside that
 * tree does not get installation-scope resolution. Without the guard the plugin
 * would fail to load entirely; with it, such a mount still runs and simply
 * reports no live form, and an installed bundle gets the form.
 *
 * @module @local/dsh-auto-round
 */

import { labSettings, researchPrompt, prepareRound, verifyRound, memorySnapshot, liveTraining, defaultInstructions } from './research.js'
import { activate, addReceipt, createStorage, finishReceipt } from './host.js'
import { readFile, writeFile, rename, mkdir, stat, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'

/** Cordis plugin identity. */
const name = 'auto-round'

/** Services this plugin requires before it activates. */
const inject = ['agents', 'sessions', 'storageDomain']

/** Message-source kind this plugin stamps on every prompt it queues. */
const SOURCE_KIND = 'auto-round'

/**
 * Row configuration, when a schema library is reachable. Every field is
 * `.volatile()` so the Settings form can edit it live: the settings service
 * projects only fields whose nearest volatile ancestor is volatile, because
 * only those can be saved without remounting the plugin.
 *
 * `undefined` is a supported outcome — `resolveConfig` returns the raw config
 * unchanged for a plugin without a schema — so a mount that cannot reach
 * schemastery still activates.
 */
const Config = await (async () => {
  try {
    const { default: z } = await import('@deepseek-ai/schemastery')
    return z.object({
      queuePath: z.string().default('').volatile(),
      statePath: z.string().default('').volatile(),
      maxRounds: z.number().default(25).volatile(),
      idleDelayMs: z.number().default(0).volatile(),
      includeSubagents: z.boolean().default(false).volatile(),
      startOnMount: z.boolean().default(false).volatile(),
      sessionMode: z.string().default('new').volatile(),
      sessionCwd: z.string().default('').volatile(),
      sessionPreset: z.string().default('').volatile(),
      httpApi: z.boolean().default(true).volatile(),
      mirrorPath: z.string().default('').volatile()
    })
  } catch {
    return undefined
  }
})()

/** Deep-freeze a plain message record the way `createUserMessage` does. */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value
  for (const key of Object.keys(value)) deepFreeze(value[key])
  return Object.freeze(value)
}

/**
 * Build the model-facing prompt for one queue item.
 * @param task - normalized task with `prompt` and optional `title`.
 * @param index - zero-based index of this task in the queue.
 * @param total - total number of tasks in the queue.
 * @returns an immutable user message ready for `agent.followup()`.
 */
function buildRoundMessage(task, index, total, verbatim = false) {
  const label = task.title ?? task.prompt.split('\n')[0].slice(0, 80)
  const text = verbatim ? task.prompt : `<auto_round>
Task: ${index + 1}/${total}${task.title === undefined ? '' : ` — ${JSON.stringify(task.title)}`}
${task.prompt}

This task was launched from the task queue. Work on THIS task only, using the current workspace and tool results as authoritative. Do not start any later task, and do not invent a task list of your own.
</auto_round>`

  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: SOURCE_KIND,
      taskIndex: index,
      taskTotal: total,
      label
    }
  })
}

/** Accept either a JSON array, `{ tasks: [...] }`, or `{ queue: [...] }`. */
function normalizeTasks(parsed) {
  const raw = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.tasks) ? parsed.tasks
      : Array.isArray(parsed?.queue) ? parsed.queue
        : undefined
  if (raw === undefined) {
    throw new Error('auto-round: the queue file must be a JSON array, or an object with a "tasks" or "queue" array')
  }
  return raw.map((item, position) => {
    if (typeof item === 'string') {
      if (item.trim().length === 0) throw new Error(`auto-round: queue item ${position} is an empty string`)
      return { prompt: item }
    }
    if (item !== null && typeof item === 'object' && typeof item.prompt === 'string' && item.prompt.trim().length > 0) {
      if (typeof item.ideaId === 'string') return { ideaId: item.ideaId, title: item.title, prompt: item.prompt }
      return item.title === undefined ? { prompt: item.prompt } : { prompt: item.prompt, title: String(item.title) }
    }
    throw new Error(`auto-round: queue item ${position} must be a non-empty string or an object with a non-empty "prompt"`)
  })
}

/**
 * Read one config value. A `.volatile()` field is delivered as a live accessor
 * carrying `.get()`, so the plugin always sees the value the Settings form last
 * wrote; a plain value is returned as-is. This keeps live edits working without
 * remounting the plugin.
 * @param reader - the raw config or one field of it.
 * @returns the current value.
 */
function readConfigValue(reader) {
  if (reader !== null && typeof reader === 'object' && typeof reader.get === 'function') return reader.get()
  return reader
}

/**
 * Resolve and validate the row config.
 * @param config - raw row config, possibly undefined.
 * @returns normalized options.
 * @throws when a required value is missing or malformed.
 */
function resolveOptions(config) {
  const raw = config ?? {}
  const configured = readConfigValue(raw.queuePath) ?? ''
  if (typeof configured !== 'string') throw new Error('queuePath 必须是文件路径。')
  const queuePath = configured.trim() || resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), 'auto-round', 'queue.json')
  const maxRounds = readConfigValue(raw.maxRounds) ?? 25
  if (!Number.isInteger(maxRounds) || maxRounds < 1) {
    throw new Error('auto-round: config.maxRounds must be a positive integer')
  }
  const idleDelayMs = readConfigValue(raw.idleDelayMs) ?? 0
  if (!Number.isInteger(idleDelayMs) || idleDelayMs < 0) {
    throw new Error('auto-round: config.idleDelayMs must be a non-negative integer')
  }
  const includeSubagents = readConfigValue(raw.includeSubagents) === true
  const startOnMount = readConfigValue(raw.startOnMount) === true
  const statePath = readConfigValue(raw.statePath)
  const sessionModeRaw = readConfigValue(raw.sessionMode)
  const sessionMode = sessionModeRaw === 'same' ? 'same' : 'new'
  const sessionCwd = readConfigValue(raw.sessionCwd)
  const sessionPreset = readConfigValue(raw.sessionPreset)
  const httpApi = readConfigValue(raw.httpApi) !== false
  const mirrorPath = readConfigValue(raw.mirrorPath)
  return {
    queuePath, hasMain: Boolean(configured.trim()),
    statePath: typeof statePath === 'string' && statePath.length > 0 ? statePath : `${queuePath}.state.json`,
    maxRounds,
    idleDelayMs,
    includeSubagents,
    // Opt-in only. A normal new-session queue always needs a user action.
    startOnMount,
    sessionMode,
    sessionCwd: typeof sessionCwd === 'string' ? sessionCwd.trim() : '',
    sessionPreset: typeof sessionPreset === 'string' ? sessionPreset.trim() : '',
    httpApi,
    mirrorPath: typeof mirrorPath === 'string' && mirrorPath.trim().length > 0
      ? mirrorPath.trim()
      : `${queuePath}.mirror.json`
  }
}

/** Read a JSON file, returning `undefined` for a missing file. */
async function readJsonIfPresent(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

/** Replace a JSON file atomically enough for a single-writer state file. */
async function writeJsonAtomic(path, value) {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

/**
 * Install the automatic next-task runner.
 * @param ctx - the plugin context.
 * @param config - the row config; see {@link resolveOptions}.
 */
function apply(ctx, config) {
  const options = resolveOptions(config)
  const storage = createStorage(ctx, readJsonIfPresent, writeJsonAtomic)
  const projects = new Map()
  const catalogPath = options.queuePath + '.projects.json'
  if (options.hasMain) projects.set('main', { id: 'main', runner: createRunner(ctx, config, true, { storage }) })
  if (!options.httpApi) return

  function workspaceChoices() {
    const cwd = options.sessionCwd || dirname(options.queuePath)
    const entries = options.hasMain || options.sessionCwd ? [{ id: 'default', name: basename(cwd) || cwd, cwd }] : []
    for (const w of ctx.get('workspaceRegistry')?.list?.() ?? []) {
      if (!w.path || entries.some(entry => entry.cwd === w.path)) continue
      entries.push({ id: String(w.id), name: w.title || basename(w.path), cwd: w.path })
    }
    return entries
  }
  function validateEntry({ id, name, cwd }) {
    if (!/^[a-f0-9-]{36}$/.test(id) || projects.has(id) || !name?.trim()) throw new Error('大任务目录无效')
    if (cwd != null && (typeof cwd !== 'string' || !cwd.trim())) throw new Error('工作区路径无效')
  }
  function mount(entry) {
    validateEntry(entry)
    const { id, name, cwd, backlog, content } = entry
    const runner = createRunner(ctx, {
      queuePath: options.queuePath + '.' + id + '.json', sessionMode: 'new',
      sessionCwd: cwd || options.sessionCwd, sessionPreset: options.sessionPreset,
      maxRounds: options.maxRounds, startOnMount: false
    }, false, { backlog, content, storage, target: entry.target, advance: entry.advance, name })
    projects.set(id, { id, name, entry, runner })
  }
  let loaded
  async function loadProjects() {
    const entries = await storage.read(catalogPath) ?? []
    for (const entry of entries) mount(entry)
  }
  let operations = Promise.resolve()
  function exclusive(fn) {
    const result = operations.then(fn)
    operations = result.catch(() => {})
    return result
  }
  async function summaries() {
    return Promise.all([...projects.values()].map(async ({ id, name, runner }) => {
      try {
        const { research, counts, chainActive, problem, workspace, paused, lab } = await runner.snapshot()
        return { id, name: name ?? (research ? '脑机接口科研' : '默认任务'),
          counts, chainActive, problem, workspace, paused, ideas: research?.pending.length,
          lab: lab && { goal: lab.goal, total: lab.results.length, latest: lab.results.at(-1)?.title, stage: lab.stage } }
      } catch (error) {
        return { id, name: name ?? '默认任务', problem: error.message }
      }
    }))
  }
  async function addProject(body) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 60) throw new Error('请输入 1 至 60 个字符的大任务名称')
    if ((await summaries()).some(p => p.name === name)) throw new Error('大任务名称已存在')
    const workspace = workspaceChoices().find(w => w.id === (body.workspace ?? 'default'))
    if (!workspace) throw new Error('关联工作区不可用，请重新选择。')
    const content = typeof body.content === 'string' ? body.content.trim() : ''
    const source = body.source ?? 'manual'
    if (!['manual', 'backlog', 'lab'].includes(source)) throw new Error('请选择子任务来源。')
    const id = randomUUID()
    const target = body.target ?? 'new'
    const advance = body.advance ?? 'auto'
    if (!['new', 'new_once'].includes(target) || !['auto', 'step'].includes(advance)) throw new Error('执行规则无效')
    const entry = { id, name, cwd: workspace.cwd, content, target, advance }
    validateEntry(entry)
    const queuePath = options.queuePath + '.' + id + '.json'
    let tasks = [], initialState
    if (source === 'lab') {
      const lab = labSettings(id, body)
      entry.content = ''
      entry.target = 'new'
      entry.advance = 'auto'
      initialState = {
        unit: { name: 'auto-round', version: 1 },
        sessions: { queue: { cursor: 0, rounds: 0, legacy: 0, deliveries: {}, lab } }
      }
    } else if (source === 'backlog') {
      if (!content) throw new Error('请填写通用提示词。')
      const backlog = body.backlog ?? 'satrans/BACKLOG.md'
      if (!['satrans/BACKLOG.md', 'BACKLOG.md'].includes(backlog)) throw new Error('不支持该清单路径。')
      const raw = await readFile(join(workspace.cwd, backlog), 'utf8').catch(() => {
        throw new Error('所选工作区无法读取 ' + backlog + '，请检查清单位置。')
      })
      entry.backlog = backlog
      tasks = parseIdeas(raw).filter(row => row.pending).map(row => ({
        ideaId: row.id, title: '#' + row.id + ' · ' + row.title, prompt: content
      }))
      initialState = {
        unit: { name: 'auto-round', version: 1 },
        sessions: { queue: { cursor: 0, rounds: 0, legacy: 0, deliveries: {}, template: content } }
      }
    } else if (typeof body.items === 'string') {
      tasks = body.items.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(prompt => ({ prompt }))
    }
    const entries = [...projects.values()].filter(p => p.entry).map(p => p.entry)
    normalizeTasks({ tasks })
    let published = false
    try {
      if (initialState) await storage.write(queuePath + '.state.json', initialState)
      await storage.write(queuePath, { tasks })
      await storage.write(catalogPath, [...entries, entry])
      published = true
      mount(entry)
    } catch (error) {
      if (published) await storage.write(catalogPath, entries)
      await storage.discard(queuePath)
      if (initialState) await storage.discard(queuePath + '.state.json')
      throw error
    }
    return { id, name }
  }
  ctx.inject(['connection'], scope => {
    function route(path, methods, handler) {
      scope.connection.fetch.register({
        path: '/api/auto-round/' + path, methods, requestBody: 'buffered',
        async fetch(request) {
          try {
            await (loaded ??= loadProjects())
            const id = request?.url ? new URL(request.url, 'http://localhost').searchParams.get('project')?.trim() || 'main' : 'main'
            const project = projects.get(id)
            if (!project && path !== 'projects') return Response.json({ error: '找不到大任务' }, { status: 404 })
            let body = null
            if (methods[0] === 'POST' || request?.method === 'POST') {
              try { body = await request?.json() } catch { throw new Error('请提供有效的 JSON 请求体。') }
              if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('请求体必须是 JSON 对象。')
            }
            if (path === 'projects' && !body && request?.url && new URL(request.url, 'http://localhost').searchParams.has('setup')) {
              return Response.json(await Promise.all(workspaceChoices().map(async ({ id, name, cwd }) => {
                const found = await stat(join(cwd, 'satrans', 'BACKLOG.md')).then(s => s.isFile(), () => false)
                return found ? { id, name, cwd, memory: 'satrans' } : { id, name, cwd }
              })))
            }
            const result = await handler(project?.runner, body)
            return result instanceof Response ? result : Response.json(result)
          } catch (error) {
            return Response.json({ error: error.message }, { status: 400 })
          }
        }
      })
    }
    route('projects', ['GET', 'POST'], (_, body) => body
      ? exclusive(() => addProject(body)) : summaries())
    route('research', ['POST'], (runner, body) => exclusive(() => runner.configureLab(body)))
    route('state', ['GET', 'HEAD'], runner => runner.snapshot())
    route('tasks', ['POST'], (runner, body) => runner.add(body))
    route('delete-task', ['POST'], (runner, body) => runner.remove(Number(body.index)))
    route('control', ['POST'], (runner, body) => exclusive(async () => {
      if (body.action !== 'pause' && [...projects.values()].some(p => p.runner !== runner && p.runner.busy())) {
        return Response.json({ error: '另一个大任务正在执行，请等它结束或暂停。' }, { status: 409 })
      }
      return runner.control(body)
    }))
    void projects.get('main')?.runner.mirror()
  })
}

function createRunner(ctx, config, primary, settings = {}) {
  const { storage } = settings
  const cwd = () => options.sessionCwd || dirname(options.queuePath)
  const backlog = settings.backlog || 'satrans/BACKLOG.md'
  /** Current options; refreshed from the live config before each drive. */
  let options = resolveOptions(config)

  /** Per-session driver state (same mode) or the single chain driver (new mode). */
  const states = new Map()
  /** Session id -> `{ cursor, rounds }`, mirrored to the durable state file. */
  let progress = {}
  /** Normalized queue, read once from disk. */
  let tasks
  /** Modification time of the cached `tasks`, used to detect queue edits. */
  let tasksStamp
  let stateLoaded = false

  // Serialize queue edits, delivery and terminal events, including synchronous
  // events emitted inside followup(). Never wait for idle inside this queue.
  let serial = Promise.resolve()
  let active
  let stopped = false
  let problem = ''
  let pendingDrives = 0
  function enqueue(fn, driver = false) {
    if (driver) pendingDrives++
    const result = serial.then(async () => {
      try { return await fn() }
      finally { if (driver) pendingDrives-- }
    })
    serial = result.catch(error => {
      if (!driver) { ctx.logger.warn(renderThrown(error)); return }
      paused = true
      problem = renderThrown(error)
      ctx.logger.warn('auto-round: ' + problem)
    })
    return result
  }

  const renderThrown = (value) => (value instanceof Error ? value.message : String(value))

  /**
   * Re-read the row config before each drive. `.volatile()` fields are live
   * accessors, so a value saved in the Settings form takes effect on the next
   * round without a restart. Switching `queuePath` or `statePath` invalidates
   * the caches of the files they name, so the next round reads the new ones
   * instead of serving a stale snapshot.
   */
  function refreshOptions() {
    const next = resolveOptions(config)
    if (next.queuePath !== options.queuePath) {
      tasks = undefined
      tasksStamp = undefined
    }
    if (next.statePath !== options.statePath) {
      progress = {}
      stateLoaded = false
    }
    options = next
    return next
  }

  /**
   * Read the queue, re-reading whenever the file has changed on disk. Editing
   * the queue between rounds is the normal way to steer the run, so a cached
   * copy from the first round would silently ignore every later edit.
   */
  async function ensureTasks() {
    let stamp
    try {
      stamp = (await stat(options.queuePath)).mtimeMs
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      if (await storage.read(options.queuePath) === undefined) throw new Error('找不到任务队列')
      stamp = (await stat(options.queuePath)).mtimeMs
    }
    if (tasks !== undefined && stamp === tasksStamp) return tasks
    const parsed = await readJsonIfPresent(options.queuePath)
    if (parsed === undefined) throw new Error(`auto-round: queue file not found: ${options.queuePath}`)
    tasks = normalizeTasks(parsed)
    tasksStamp = stamp
    return tasks
  }

  let loading
  function ensureState() {
    return loading ??= loadState().finally(() => { loading = undefined })
  }

  async function loadState() {
    if (stateLoaded) return
    const parsed = await storage.read(options.statePath)
    progress = parsed?.sessions ?? {}
    // Older state files may carry tasks as a bare array; normalize to the
    // `{ cursor, rounds, deliveries }` shape so delivery lookups stay uniform.
    for (const key of Object.keys(progress)) {
      const value = progress[key]
      if (Array.isArray(value)) progress[key] = { cursor: value.length, rounds: value.length, deliveries: {} }
      else if (value !== null && typeof value === 'object' && value.deliveries === undefined) {
        progress[key] = { cursor: value.cursor ?? 0, rounds: value.rounds ?? 0, deliveries: {} }
      }
    }
    if (options.sessionMode === 'new' && !progress.queue) {
      // Legacy cursors meant delivered, not necessarily completed.
      const old = Object.values(progress).sort((a,b) => b.cursor - a.cursor)[0]
      const cursor = old?.cursor ?? 0
      progress.queue = { cursor, legacy: cursor, rounds: 0, deliveries: { ...old?.deliveries } }
    }
    stateLoaded = true
  }

  /** Persist progress; a failure is fatal for this session rather than silently re-running tasks. */
  async function persistState() {
    await storage.write(options.statePath, { unit: { name: 'auto-round', version: 1 }, sessions: progress })
  }

  // A process exit can occur after the Session was saved but before progress
  // was committed. Verify the exact message ID without waking its agent.
  async function recoverReceipt(persistence, record) {
    const receipt = record.receipts?.at(-1)
    // 2.0.0 saved this specific validation failure only after DSH completion.
    // Recheck the original artifacts without sending a new prompt or resuming.
    if (receipt?.status === 'stopped' && receipt.reason === '实验缺少真实数值指标。'
      && record.lab?.reason === receipt.reason && receipt.round?.runId
      && receipt.index === record.cursor && receipt.messageId === record.inFlight
      && receipt.deliveredAt && receipt.endedAt && record.deliveries[receipt.index] === receipt.sessionId) {
      await confirmResearch(record, receipt)
      await writeMirror()
      return
    }
    if (!receipt || !['running', 'sending'].includes(receipt.status)) return
    const history = receipt.index < record.cursor
    if (!history && (record.inFlight !== receipt.messageId || receipt.index !== record.cursor)) return
    const handle = await persistence.open(receipt.sessionId, 'read')
    let events
    try {
      events = (await handle.read()).events
    } finally {
      await handle.close()
    }
    const start = events.findIndex(e => e.type === 'user/message' && e.data.id === receipt.messageId)
    if (start < 0) return
    const end = events.slice(start + 1).find(e => e.type === 'turn/start' || e.type === 'turn/end')
    if (end?.type !== 'turn/end' || stopped) return
    const reason = end.data.reason?.kind
    if (!['completed', 'error', 'aborted', 'max-tokens'].includes(reason)) return
    if (receipt.round && record.lab) {
      if (reason === 'completed') await confirmResearch(record, receipt)
      else {
        receipt.status = 'stopped'
        receipt.reason = reason
        await persistState()
      }
      await writeMirror()
      return
    }
    const ok = reason === 'completed' && (!receipt.ideaId ||
      (await readIdeas())?.some(i => i.id === receipt.ideaId && i.done))
    receipt.status = ok ? 'done' : 'stopped'
    receipt.reason = ok ? 'completed' : reason === 'completed' ? '清单未确认完成' : reason
    receipt.recoveredAt = new Date().toISOString()
    if (ok && history) {
      record.outcomes ??= {}
      record.outcomes[receipt.sessionId] = 'done'
    } else if (ok) {
      record.cursor++
      record.rounds++
      delete record.inFlight
    }
    await persistState()
    await writeMirror()
  }

  // Inspect only the turn that admitted this exact queue entry. A later
  // manual conversation in the same session must not change its outcome.
  async function reconcileLegacy(storage) {
    await ensureState()
    const record = progress.queue
    if (!record || active || stopped) return
    await recoverReceipt(storage, record)
    if (!record.legacy) return
    record.outcomes ??= {}
    for (const [key, id] of Object.entries(record.deliveries)) {
      const index = Number(key)
      if (index >= record.legacy || record.outcomes[id] || stopped) continue
      try {
        const handle = await storage.open(id, 'read')
        try {
          const { events } = await handle.read()
          const start = events.findIndex(e => e.type === 'user/message'
            && e.data.source?.kind === SOURCE_KIND && e.data.source.taskIndex === index)
          if (start < 0) continue
          const end = events.slice(start + 1).find(e => e.type === 'turn/end' || e.type === 'turn/start')
          if (end?.type !== 'turn/end') continue
          const reason = end.data.reason?.kind
          if (reason === 'completed') record.outcomes[id] = 'done'
          if (['aborted', 'error', 'max-tokens'].includes(reason)) record.outcomes[id] = 'stopped'
        } finally {
          await handle.close()
        }
      } catch (error) {
        ctx.logger.warn(`auto-round: cannot verify ${id}: ${renderThrown(error)}`)
      }
    }
    if (!stopped) await writeMirror()
  }

  function progressFor(sessionId) {
    progress[sessionId] ??= { cursor: 0, rounds: 0 }
    return progress[sessionId]
  }

  function deliveryHistory() {
    const receipts = progress.queue?.receipts ?? []
    const known = new Set(receipts.filter(r => !r.continued).map(r => r.sessionId))
    const old = snapshotTasks().filter(t => t.sessionId && !known.has(t.sessionId)).reverse().map(t => ({
      index: t.index, title: t.title, sessionId: t.sessionId, prompt: t.prompt,
      status: progress.queue?.outcomes?.[t.sessionId] ?? t.status, legacy: true
    }))
    return [...receipts].reverse().map(r => {
      if (active?.messageId !== r.messageId && ['sending', 'running'].includes(r.status)) {
        return { ...r, status: 'sent', reason: '离线期间未确认结果，请查看原对话。' }
      }
      return r
    }).concat(old)
  }

  // Reserve before creation. If activation fails, reuse only a confirmed,
  // empty reservation. Never treat a failed lookup as proof of absence.
  async function reserveSession(record, index) {
    if (record.reservation && (record.reservation.index !== index || record.reservation.ideaId !== tasks[index]?.ideaId)) throw new Error('待恢复会话与当前任务不匹配')
    const reserved = record.reservation
    const sessionId = reserved?.sessionId ?? 'session-' + randomUUID()
    if (!reserved) {
      record.reservation = { index, sessionId, ideaId: tasks[index]?.ideaId }
      await persistState()
    }
    if (stopped) return
    const exists = reserved && (ctx.agents?.get?.(sessionId) ||
      await ctx.get('sessionPersistence')?.stat?.(sessionId))
    const agent = await activate(ctx, sessionId, options, !exists, true)
    if (agent.inbox?.nextTurn?.length || agent.status === 'running' ||
      agent.session.surface?.nodes?.length || agent.session.events?.some?.(e => e.type === 'user/message')) {
      throw new Error('预留对话已在使用，已停止重复投递。')
    }
    return { sessionId, agent }
  }

  async function deliver(run, message, title) {
    const record = progress.queue
    const receipt = run.receipt = addReceipt(record, run, message, title)
    if (run.ideaId) receipt.ideaId = run.ideaId
    if (run.round) receipt.round = run.round
    if (!run.history) {
      record.deliveries[run.index] = run.sessionId
      record.inFlight = message.id
      delete record.reservation
    }
    await persistState()
    if (stopped) return
    active = run
    try {
      await run.agent.followup(message)
      const saved = await ctx.sessions.flush(run.agent.session)
      if (!saved) throw new Error('DSH 未确认消息已保存，请先检查原对话。')
      receipt.deliveredAt = new Date().toISOString()
      if (active === run) receipt.status = 'running'
      await persistState()
    } catch (error) {
      if (active === run) active = undefined
      paused = true
      finishReceipt(run, 'stopped', renderThrown(error))
      await persistState()
      throw error
    }
  }

  /** Name a fresh Session after its task; a failure is logged and does not stop the chain. */
  function nameFreshSession(agent, task) {
    const titles = ctx.get('sessionTitle')
    if (titles === undefined) return
    try {
      if (titles.get(agent.session) === undefined) {
        titles.rename(agent.session, task.title ?? task.prompt.split('\n')[0].slice(0, 60))
      }
    } catch (error) {
      ctx.logger.warn(`auto-round: fresh Session was not named: ${renderThrown(error)}`)
    }
  }

  function chainProblem() {
    return problem || progress.queue?.lab?.reason || (progress.queue?.inFlight && !active ? '上次任务未确认完成，请检查原对话后再重试。' : '')
  }

  // ── HTTP surface for the UI panel ──────────────────────────────────────────

  /**
   * Build the task list for the UI and mirror, deriving each task's status
   * from the driver cursor and attaching the Session that received it (when
   * one was delivered) so the panel can navigate to it.
   */
  function snapshotTasks() {
    const driverRecord = progress.queue
    const cursor = driverRecord?.cursor ?? 0
    const deliveries = driverRecord?.deliveries ?? {}
    const lab = driverRecord?.lab
    let rows = tasks ?? []
    if (lab) {
      rows = rows.slice(0, lab.base).concat(lab.results.map(result => ({
        title: result.title, prompt: result.summary, phase: result.phase
      })))
      if (driverRecord.inFlight) rows.push({ title: '科研轮次 ' + (lab.results.length + 1), prompt: lab.prompt })
    }
    return rows.map((task, index) => ({
      index,
      ideaId: task.ideaId,
      title: task.title ?? '',
      prompt: task.prompt,
      status: active?.index === index ? 'running'
        : index < driverRecord?.legacy ? (driverRecord.outcomes?.[deliveries[index]] ?? 'sent') : index < cursor ? 'done'
        : index === cursor && driverRecord?.inFlight ? 'stopped' : 'pending',
      sessionId: deliveries[index] ?? null,
    }))
  }

  /** Write the UI mirror file after every queue/state change. */
  async function writeMirror() {
    if (!options.httpApi) return
    try {
      await ensureTasks()
      await ensureState()
      const driverRecord = progress.queue
      await writeJsonAtomic(options.mirrorPath, {
        unit: { name: 'auto-round-mirror', version: 1 },
        updatedAt: new Date().toISOString(),
        sessionMode: options.sessionMode,
        queuePath: options.queuePath,
        maxRounds: options.maxRounds,
        cursor: driverRecord?.cursor ?? 0,
        rounds: driverRecord?.rounds ?? 0,
        chainActive: Boolean(active),
        problem: chainProblem(),
        paused,
        tasks: snapshotTasks(),
      })
    } catch (error) {
      ctx.logger.warn(`auto-round: mirror write failed: ${renderThrown(error)}`)
    }
  }

  /** Shared DELETE /tasks/:index handler body. */
  async function handleDeleteTask(index) {
    try {
      const count = await enqueue(() => removeTask(index))
      return { status: 200, value: { ok: true, count } }
    } catch (error) {
      return { status: 400, value: { error: renderThrown(error) } }
    }
  }

  async function continueTask({ index, sessionId }) {
    if (stopped || active || !paused || options.sessionMode !== 'new') throw new Error('请等待当前任务结束。')
    await ensureState()
    await ensureTasks()
    const record = progress.queue
    const row = snapshotTasks()[index]
    if (!Number.isInteger(index) || !sessionId || row?.sessionId !== sessionId || row.status !== 'stopped') {
      throw new Error('任务状态已变化，请刷新后重试。')
    }
    const history = index < record.cursor
    if (record.lab && history) throw new Error('自主科研已接管，旧任务仅保留历史。')
    if (history && record.inFlight) throw new Error('请先处理当前未完成任务。')
    const ideaId = row.ideaId ?? row.title.match(/^想法\s*#(\d+[a-z]?)/i)?.[1]
    if (ideaId) {
      const ideas = await readIdeas()
      if (!ideas?.some(i => i.id === ideaId && i.pending)) throw new Error('该编号不在科研待办中，请检查 BACKLOG.md。')
    }
    const agent = await activate(ctx, sessionId, options, false)
    if (stopped || agent?.session?.id !== sessionId || agent.status !== 'idle' || agent.inbox?.nextTurn?.length) {
      throw new Error('关联对话无法使用或正在执行，请先打开对话检查。')
    }
    if (record.lab) {
      await startResearch(record, { agent, sessionId })
      await writeMirror()
      return
    }
    const instruction = ideaId
      ? '继续本对话中未完成的科研任务 #' + ideaId + '。核查运行进程、日志和已有产物，从断点继续，避免重复训练。只处理这个编号，验收完成后在 ' + backlog + ' 将对应状态写为 done，未完成保留 pending。'
      : '继续本对话中上次中止的任务。先核对进度和已有结果，只完成剩余工作，避免重复操作。'
    const message = buildRoundMessage({ title: row.title, prompt: instruction }, index, tasks.length, true)
    problem = ''
    paused = history
    await deliver({ agent, index, history, sessionId, ideaId, continued: true,
      messageId: message.id, admitted: false, completed: false }, message, row.title)
    await writeMirror()
  }

  /** Shared POST /control handler body: parks or resumes the runner. */
  async function handleControl(body) {
    const action = typeof body?.action === 'string' ? body.action : ''
    if (action === 'continue') {
      try {
        await enqueue(() => continueTask(body))
        return { status: 200, value: { ok: true } }
      } catch (error) {
        return { status: 409, value: { error: renderThrown(error) } }
      }
    }
    if (active?.history) return { status: 409, value: { error: '正在继续历史任务。' } }
    if (action !== 'pause' && action !== 'resume') {
      return { status: 400, value: { error: 'action must be "pause" or "resume"' } }
    }
    if (options.sessionMode === 'new') {
      await enqueue(async () => {
        if (stopped || active?.history) return
        await ensureState()
        paused = action === 'pause'
        if (primary && progress.queue.lab && Boolean(progress.queue.userPaused) !== paused) {
          progress.queue.userPaused = paused
          await persistState()
        }
        if (!paused && !active) {
          refreshOptions()
          await ensureState()
          if (progress.queue.lab) {
            problem = ''
            await driveChain()
            await writeMirror()
            return
          }
          const ideas = await readIdeas()
          if (ideas && progress.queue.template) {
            await syncIdeas(ideas, progress.queue.template)
          } else {
            await ensureTasks()
            if (tasks[progress.queue.cursor]?.ideaId) throw new Error('请先保存科研通用提示词。')
          }
          progress.queue.rounds = 0
          problem = ''
          await driveChain()
        }
        await writeMirror()
      }, true).catch(() => {})
      if (problem && action === 'resume' && !active) return { status: 409, value: { error: problem } }
    } else {
      paused = action === 'pause'
      if (!paused) for (const state of states.values()) requestDrive(state)
      await writeMirror()
    }
    return { status: 200, value: { ok: true, paused } }
  }

  /** Build the current queue/state snapshot for the UI. */
  async function buildSnapshot() {
    // Read after the current delivery or completion has committed its status.
    await serial
    await ensureTasks()
    await ensureState()
    const driverRecord = progress.queue
    const profile = driverRecord?.lab
    // Keep pause and history available even while the agent rewrites the table.
    const memory = profile && await memorySnapshot(cwd(), profile, parseIdeas)
      .catch(error => ({ ideas: [], readError: renderThrown(error) }))
    let readError = memory?.readError
    const ideas = memory?.ideas ?? await readIdeas().catch(error => {
      readError = renderThrown(error)
      return []
    })
    const lab = profile && {
      ...profile, ...memory, effectivePrompt: researchPrompt(profile),
      live: await liveTraining(cwd(), profile, active?.round),
      stage: memory.readError ? '检查科研记录' : !memory.ready ? '初始化' : ideas.some(i => i.pending) ? '自主实验' : '总结与创新',
      lastAttempt: driverRecord.receipts?.at(-1)?.status,
    }
    const tasks = snapshotTasks()
    return {
      sessionMode: options.sessionMode,
      queuePath: options.queuePath,
      maxRounds: options.maxRounds,
      cursor: driverRecord?.cursor ?? 0,
      rounds: driverRecord?.rounds ?? 0,
      chainActive: Boolean(active),
      problem: readError || chainProblem(),
      paused,
      lab, defaultInstructions, defaultMemory: backlog.startsWith('satrans/') && ideas ? 'satrans' : '.',
      target: lab ? 'new' : settings.target ?? 'new',
      advance: settings.advance ?? 'auto',
      history: deliveryHistory(),
      continuingHistory: Boolean(active?.history),
      workspace: basename(options.sessionCwd || dirname(options.queuePath)),
      instructions: ideas ? driverRecord?.template : settings.content,
      research: ideas && { pending: ideas.filter(i => i.pending), template: driverRecord?.template ?? "" },
      tasks,
      counts: {
        total: tasks.length,
        stopped: tasks.filter(task => task.status === 'stopped').length,
        sent: tasks.filter(task => task.status === 'sent').length,
        done: tasks.filter(task => task.status === 'done').length,
        running: tasks.filter(task => task.status === 'running').length,
        pending: tasks.filter(task => task.status === 'pending').length,
      },
    }
  }

  async function readIdeas() {
    if ((!primary && !settings.backlog) || options.sessionMode !== 'new') return
    const path = join(options.sessionCwd || dirname(options.queuePath), backlog)
    let source
    try {
      source = await readFile(path, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT' && !settings.backlog && !progress.queue?.template) return
      throw error
    }
    return parseIdeas(source)
  }

  // Keep the delivered prefix immutable. Only pending ideas belong to this batch.
  async function syncIdeas(ideas, template, continuing = false) {
    await ensureTasks()
    const record = progress.queue
    const rest = tasks.slice(record.cursor)
    if (rest.some(task => !task.ideaId)) throw new Error('请先处理已有的手动任务，再启用科研清单。')
    if (record.inFlight) {
      const previous = rest[0]
      const row = ideas.find(i => i.id === previous?.ideaId)
      if (row?.done) {
        record.cursor++
        delete record.inFlight
        await persistState()
      } else if (!row?.pending) throw new Error('上次任务状态不明确，请核对 BACKLOG.md。')
    }
    const remaining = tasks.slice(record.cursor)
    if (record.cursor > tasks.length) throw new Error('队列历史与进度不一致，请检查任务文件。')
    const batch = continuing ? remaining.map(task => task.ideaId) : ideas.filter(i => i.pending).map(i => i.id)
    // Preserve the session link and slot of a failed task even when a
    // lower-numbered idea has since been added to the backlog.
    if (record.inFlight && batch[0] !== remaining[0].ideaId) {
      batch.splice(batch.indexOf(remaining[0].ideaId), 1)
      batch.unshift(remaining[0].ideaId)
    }
    const next = batch.map(id => {
      const row = ideas.find(i => i.id === id)
      if (!row) throw new Error('清单中缺少 #' + id + '，已暂停。')
      if (!row.pending) return null
      return { ideaId: id, title: '#' + id + ' · ' + row.title, prompt: template }
    }).filter(Boolean)
    const list = [...tasks.slice(0, record.cursor), ...next]
    if (JSON.stringify(remaining) !== JSON.stringify(next)) {
      await storage.write(options.queuePath, { tasks: list })
      tasks = list
      tasksStamp = undefined
    }
    return list.length
  }

  async function savePrompt(prompt, title) {
    await ensureState()
    if (progress.queue?.lab) throw new Error('请在科研设置中编辑固定提示词。')
    const ideas = await readIdeas()
    if (ideas) {
      if (active || !paused) throw new Error('请等当前轮结束并暂停后再更换提示词。')
      const count = await syncIdeas(ideas, prompt)
      progress.queue.template = prompt
      await persistState()
      await writeMirror()
      return count
    }
    const existing = await readJsonIfPresent(options.queuePath)
    const list = normalizeTasks(existing ?? { tasks: [] })
    list.push({ title, prompt })
    await storage.write(options.queuePath, { tasks: list })
    tasks = undefined
    tasksStamp = undefined
    await writeMirror()
    return list.length
  }

  /**
   * Remove one task from the queue by its zero-based index. Only a task the
   * runner has not reached may be removed: deleting a done or running entry
   * would desynchronize the persisted cursor from the queue. The index refers
   * to the queue file itself, which is the source of truth.
   * @param index - zero-based task index in the current queue.
   * @returns the number of remaining tasks.
   * @throws when the index is out of range or the task already started.
   */
  async function removeTask(index) {
    if (!Number.isInteger(index) || index < 0) throw new Error('index must be a non-negative integer')
    const existing = await readJsonIfPresent(options.queuePath)
    if (existing === undefined) throw new Error(`queue file not found: ${options.queuePath}`)
    const list = normalizeTasks(existing)
    if (index >= list.length) throw new Error(`task index ${index} is out of range (queue holds ${list.length} task(s))`)
    await ensureState()
    if (progress.queue?.lab) throw new Error('自主科研任务不能手动删除。')
    const record = progress.queue ?? Object.values(progress)[0]
    const cursor = record?.cursor ?? 0
    if (index < cursor || (index === cursor && (record?.inFlight || record?.reservation))) throw new Error(`task ${index + 1} has already started and cannot be removed`)
    if (list[index].ideaId) throw new Error('请在 BACKLOG.md 中调整科研任务状态。')
    list.splice(index, 1)
    await storage.write(options.queuePath, { tasks: list })
    tasks = undefined
    tasksStamp = undefined
    await writeMirror()
    return list.length
  }

  /**
   * Whether the runner may take the next queued task. `false` parks the chain
   * between the current task's completion and the next delivery; `true` resumes
   * it. Both directions only take effect on the next drive, so a running turn
   * is never interrupted.
   */
  let paused = options.sessionMode === 'new'

  // ── same mode (original) ────────────────────────────────────────────────────

  /** Create state for an exact live agent. */
  function stateFor(agent) {
    let state = states.get(agent)
    if (state !== undefined) return state
    state = {
      agent,
      attempt: undefined,
      competingQueued: false,
      needsCheckpoint: false,
      requested: false,
      run: undefined,
      stopping: false,
      lastTurnOk: true,
      /** Whether a turn has already ended in this session, arming the runner. */
      armed: options.startOnMount,
      finished: false
    }
    states.set(agent, state)
    return state
  }

  /** Whether this exact lifecycle is quiescent with no competing prompt. */
  function readyToDrive(state) {
    const { agent } = state
    if (state.stopping || state.finished) return false
    if (ctx.agents.get(agent.id) !== agent) return false
    if (agent.status !== 'idle') return false
    if (state.competingQueued) return false
    if (!options.includeSubagents && !ctx.agents.roots().includes(agent)) return false
    return true
  }

  function readyAfterCheckpoint(state) {
    return readyToDrive(state) && !state.needsCheckpoint
  }

  /** Stop automatic continuation for one session, with a reason recorded in the log. */
  function finish(state, reason) {
    state.finished = true
    state.attempt = undefined
    ctx.logger.info(`auto-round: stopping automatic continuation for session "${state.agent.id}": ${reason}`)
  }

  /** Re-read every condition an awaited checkpoint may have changed. */
  async function drive(state) {
    const { agent } = state
    if (!readyToDrive(state)) return

    // Pick up any value the Settings form saved since the last round.
    try {
      refreshOptions()
    } catch (error) {
      finish(state, `configuration is invalid: ${renderThrown(error)}`)
      return
    }

    if (state.needsCheckpoint) {
      state.needsCheckpoint = false
      try {
        await ctx.sessions.flush(agent.session)
      } catch (error) {
        finish(state, `durability checkpoint failed: ${renderThrown(error)}`)
        return
      }
      if (!readyAfterCheckpoint(state)) return
    }

    // A round we queued is still being claimed or written; wait for its edge
    // instead of starting another one from this idle notification.
    const attempt = state.attempt
    if (attempt !== undefined) {
      if (attempt.cancelled) {
        state.attempt = undefined
        finish(state, 'the queued task was dropped from the inbox before it started')
        return
      }
      if (attempt.phase !== 'admitted') {
        // Still pending: the runtime may not have claimed it yet, and a human
        // prompt inserted ahead of it must not delete our reservation.
        return
      }
      state.attempt = undefined
      state.needsCheckpoint = true
      state.requested = true
      return
    }

    if (state.needsCheckpoint) return

    if (!state.lastTurnOk) {
      finish(state, 'the previous turn did not complete normally')
      return
    }

    // Nothing has finished yet in this session: this is a wait, not a terminal
    // stop, because the next completed turn arms the runner. A mount already
    // carrying saved progress resumes the same session's chain without waiting
    // for another completion; a fresh mount still waits for the first round.
    if (!state.armed) {
      const record = progress[agent.id]
      if (!(options.startOnMount || state.startResumed) && record === undefined) return
      if (record === undefined) state.armed = true
      else state.startResumed = true
    }

    await ensureTasks()
    await ensureState()

    const record = progressFor(agent.id)
    if (record.rounds >= options.maxRounds) {
      finish(state, `reached the configured limit of ${options.maxRounds} rounds`)
      return
    }
    if (record.cursor >= tasks.length) {
      finish(state, `queue exhausted (${tasks.length} task(s) ran)`)
      return
    }
    if (paused) return

    if (options.idleDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, options.idleDelayMs))
    if (!readyToDrive(state)) return

    const index = record.cursor
    const message = buildRoundMessage(tasks[index], index, tasks.length)
    state.attempt = { messageId: message.id, index, phase: 'queued', cancelled: false }

    try {
      agent.followup(message)
      // Reserve the slot only once the follow-up was accepted, so a throw cannot skip a task.
      record.cursor = index + 1
      record.rounds += 1
      record.deliveries ??= {}
      record.deliveries[index] = agent.id
      await persistState()
      await writeMirror()
    } catch (error) {
      state.attempt = undefined
      finish(state, `could not queue task ${index + 1}: ${renderThrown(error)}`)
    }
  }

  /** Coalesce triggers onto one agent-local serialized driver. */
  function requestDrive(state) {
    if (state.stopping) return
    state.requested = true
    if (state.run !== undefined) return
    let run
    try {
      run = ctx.agents.withoutInitiator(async () => {
        while (state.requested && !state.stopping) {
          state.requested = false
          try {
            await drive(state)
          } catch (error) {
            ctx.logger.warn(`auto-round: driver failed for session "${state.agent.id}": ${renderThrown(error)}`)
            finish(state, `unexpected driver error: ${renderThrown(error)}`)
          }
        }
      })
    } catch (error) {
      ctx.logger.warn(`auto-round: could not start driver for session "${state.agent.id}": ${renderThrown(error)}`)
      finish(state, `could not start the driver: ${renderThrown(error)}`)
      return
    }
    state.run = run
    const retire = () => {
      state.run = undefined
      if (state.requested && !state.stopping) requestDrive(state)
    }
    run.then(retire, (error) => {
      ctx.logger.warn(`auto-round: driver task rejected for session "${state.agent.id}": ${renderThrown(error)}`)
      finish(state, `driver task rejected: ${renderThrown(error)}`)
      retire()
    })
  }

  async function configureLab(body) {
    await ensureState()
    await ensureTasks()
    if (options.sessionMode !== 'new' || !paused || active || stopped) throw new Error('请先暂停并等待当前轮结束。')
    const record = progress.queue
    if (record.inFlight || record.reservation) throw new Error('请先确认上次执行的结果，再变更科研设置。')
    if (!record.lab && tasks.slice(record.cursor).some(t => !t.ideaId)) throw new Error('请先处理未完成的手动子任务。')
    const before = record.lab
    const profile = labSettings(before?.id ?? randomUUID(), body, before?.base ?? record.cursor)
    if (before && profile.memory !== before.memory) throw new Error('请保留项目原有的科研记忆目录。')
    record.lab = { ...profile, results: before?.results ?? [] }
    try { await persistState() } catch (error) { record.lab = before; throw error }
    problem = ''
    await writeMirror()
    return { ok: true }
  }

  async function startResearch(record, existing) {
    const lab = record.lab
    const index = record.cursor
    const retry = record.inFlight && record.receipts?.find(r => r.messageId === record.inFlight)?.round
    const round = await prepareRound(cwd(), lab, parseIdeas, writeJsonAtomic, retry)
    if (stopped) return
    const target = existing ?? await reserveSession(record, index)
    if (stopped) return
    const { agent, sessionId } = target
    const title = (settings.name || '自主科研') + ' · 第 ' + (lab.results.length + 1) + ' 轮'
    const task = { title, prompt: researchPrompt(lab) }
    if (!existing) nameFreshSession(agent, task)
    const message = buildRoundMessage(task, index, index + 1, true)
    paused = false
    problem = ''
    lab.reason = ''
    if (primary) record.userPaused = false
    await deliver({ agent, index, sessionId, round, continued: Boolean(existing), messageId: message.id,
      admitted: false, completed: false }, message, title)
  }

  async function confirmResearch(record, receipt) {
    const lab = record.lab
    let result
    try {
      result = await verifyRound(cwd(), lab, receipt.round, parseIdeas)
    } catch (err) {
      paused = true
      problem = lab.reason = renderThrown(err)
      finishReceipt({ receipt }, 'stopped', problem)
      await persistState()
      return false
    }
    const endedAt = receipt.endedAt ?? result.endedAt
    lab.results.push({ ...result, endedAt, sessionId: receipt.sessionId })
    lab.reason = result.pauseReason
    if (lab.reason) paused = true
    receipt.title = result.title
    finishReceipt({ receipt }, 'done', 'completed')
    receipt.endedAt = endedAt
    record.cursor++
    record.rounds++
    delete record.inFlight
    try { await persistState() } catch (error) {
      lab.results.pop()
      record.cursor--
      record.rounds--
      record.inFlight = receipt.messageId
      throw error
    }
    return true
  }

  // ── new mode (fresh Session per task) ───────────────────────────────────────

  async function driveChain() {
    if (paused || active || stopped) return
    await ensureTasks()
    const record = progress.queue
    const index = record.cursor
    if (record.lab) return startResearch(record)
    if (index >= tasks.length || (!tasks[index]?.ideaId && record.rounds >= options.maxRounds)) {
      paused = true
      return
    }
    const task = tasks[index]
    const reuse = settings.target === 'new_once'
    const shared = reuse && record.sharedSessionId
    const created = shared
      ? { sessionId: shared, agent: await activate(ctx, shared, options, false) }
      : await reserveSession(record, index)
    if (stopped) return
    const { agent, sessionId } = created
    if (shared && (agent.status !== 'idle' || agent.inbox?.nextTurn?.length)) {
      throw new Error('复用会话仍有其他任务，请在空闲后继续。')
    }
    if (reuse) record.sharedSessionId = sessionId
    const assigned = task.ideaId ? {
      ...task,
      prompt: task.prompt + '\n\n【本轮指定任务】只执行 ' + backlog + ' 中的 #' + task.ideaId
        + '，优先于通用提示词中的选题顺序。完成并验收后将该行状态改为 done（可附结论）；未完成时保留 pending。不要执行其他编号。'
    } : settings.content ? {
      ...task, prompt: settings.content + '\n\n【本轮子任务】\n' + task.prompt
    } : task
    const message = buildRoundMessage(assigned, index, tasks.length, true)
    if (!shared) nameFreshSession(agent, reuse ? { ...task, title: settings.name } : task)
    await deliver({ agent, index, sessionId, ideaId: task.ideaId,
      messageId: message.id, admitted: false, completed: false }, message, task.title ?? message.source.label)
    ctx.logger.info(`auto-round: started task ${index + 1} in ${sessionId}`)
  }

  function failTask(run, reason) {
    if (!run || run !== active || stopped) return
    active = undefined
    paused = true
    problem = '任务未正常完成（' + reason + '），已停止。'
    ctx.logger.warn('auto-round: ' + problem)
    finishReceipt(run, 'stopped', reason)
    void enqueue(async () => { await persistState(); await writeMirror() }, true)
  }

  function observeTurn(session, event) {
    const run = active
    if (!run || stopped || session.id !== run.sessionId || run.completed) return
    if (event.type === 'user/message' && event.data.id === run.messageId) run.admitted = true
    if (event.type !== 'turn/end') return
    const reason = event.data.reason.kind
    if (reason === 'blocked' || reason === 'interrupted' || reason === 'forked') return
    if (!run.admitted || reason !== 'completed') {
      failTask(run, reason)
      return
    }
    run.completed = true
    // Idle alone can also mean cancellation or an empty inbox before admission.
    Promise.resolve().then(() => run.agent.whenIdle()).then(() => {
      void enqueue(async () => {
        if (stopped || active !== run) return
        active = undefined
        const record = progress.queue
        if (run.round) {
          const accepted = await confirmResearch(record, run.receipt)
          if (accepted && !paused) await driveChain()
          await writeMirror()
          return
        }
        let ideas
        try {
          if (run.ideaId) ideas = await readIdeas()
        } catch (error) {
          finishReceipt(run, 'stopped', renderThrown(error))
          await persistState()
          throw error
        }
        if (run.ideaId && !ideas?.some(row => row.id === run.ideaId && row.done)) {
          paused = true
          problem = '#' + run.ideaId + ' 尚未在 BACKLOG.md 中标为 done，已暂停，请检查原对话。'
          finishReceipt(run, 'stopped', problem)
          await persistState()
          await writeMirror()
          return
        }
        finishReceipt(run, 'done', 'completed')
        if (run.history) {
          // A historical delivery owns its existing row, never the next queue slot.
          record.outcomes[run.sessionId] = 'done'
          await persistState()
          if (ideas && record.template) await syncIdeas(ideas, record.template, true)
          await writeMirror()
          return
        }
        record.cursor++
        record.rounds++
        delete record.inFlight
        try {
          await persistState()
        } catch (error) {
          record.cursor--
          record.rounds--
          record.inFlight = run.messageId
          throw error
        }
        if (ideas) await syncIdeas(ideas, record.template, true)
        if (settings.advance === "step") paused = true
        await driveChain()
        await writeMirror()
      }, true)
    }, error => failTask(run, renderThrown(error)))
  }

  // ── lifecycle wiring ────────────────────────────────────────────────────────

  ctx.effect(function* () {
    ctx.on('agent/created', ({ agent }) => {
      if (options.sessionMode === 'new') return
      const state = stateFor(agent)
      state.attempt = undefined
      state.competingQueued = false
      state.needsCheckpoint = false
      state.finished = false
      state.armed = options.startOnMount
      requestDrive(state)
    })

    ctx.on('agent/disposed', ({ agent }) => {
      if (active?.agent === agent && !active.completed) failTask(active, '会话关闭')
      states.delete(agent)
    })

    ctx.on('agent/error', ({ agent }) => {
      if (active?.agent === agent) failTask(active, '执行错误')
      if (options.sessionMode === 'new') return
      const state = states.get(agent)
      if (state !== undefined) finish(state, 'the agent reported an error')
    })

    ctx.on('agent/status', ({ agent, status }) => {
      if (options.sessionMode === 'new') return
      if (status !== 'idle') return
      const state = stateFor(agent)
      state.competingQueued = false
      requestDrive(state)
    })

    ctx.on('agent/inbox/inserted', ({ agent, message }) => {
      if (options.sessionMode === 'new') return
      if (!agent.inbox.nextTurn.some((candidate) => candidate.id === message.id)) return
      const state = stateFor(agent)
      const attempt = state.attempt
      // Our own queued round is not competing input.
      if (attempt !== undefined && attempt.messageId === message.id) return
      state.competingQueued = true
    })

    ctx.on('agent/inbox/claimed', ({ agent, message }) => {
      if (options.sessionMode === 'new') return
      const attempt = states.get(agent)?.attempt
      if (attempt !== undefined && attempt.messageId === message.id) attempt.phase = 'claimed'
    })

    ctx.on('agent/inbox/discarded', ({ agent, message }) => {
      if (active?.messageId === message.id) failTask(active, '消息被取消')
      if (options.sessionMode === 'new') return
      const attempt = states.get(agent)?.attempt
      if (attempt !== undefined && attempt.messageId === message.id) attempt.cancelled = true
    })

    ctx.on('session/event', (session, event) => {
      if (options.sessionMode === 'new') return observeTurn(session, event)
      const agent = ctx.agents.get(session.id)
      if (agent === undefined || agent.session !== session) return

      const state = states.get(agent)
      if (state === undefined) return

      if (event.type === 'user/message') {
        const attempt = state.attempt
        if (attempt !== undefined && event.data.id === attempt.messageId) attempt.phase = 'admitted'
        return
      }

      if (event.type === 'turn/end') {
        const kind = event.data.reason.kind
        if (kind === 'completed') {
          state.lastTurnOk = true
          state.armed = true
          return
        }
        if (kind === 'blocked' || kind === 'interrupted' || kind === 'forked') return
        // A human stop, a provider error, or an exhausted output budget ends the run.
        state.lastTurnOk = false
        if (state.attempt !== undefined && state.attempt.phase !== 'admitted') {
          finish(state, `the turn ended as "${kind}" before the queued task started`)
        }
      }
    })

    // Fail closed: drop our own stale prompt before its step can enter.
    ctx.on('agent/pre-step', async ({ agent, messages }, next) => {
      if (options.sessionMode === 'new') return next()
      const submitted = messages.find((message) => message.source?.kind === SOURCE_KIND)
      if (submitted === undefined) return next()
      if (messages.length > 1) return next()

      const state = states.get(agent)
      const attempt = state?.attempt
      const valid = state !== undefined && !state.stopping && !state.finished
        && attempt !== undefined && attempt.messageId === submitted.id && attempt.phase === 'claimed'

      if (!valid) {
        if (state !== undefined) state.attempt = undefined
        return { kind: 'reject' }
      }
      return next()
    })

    if (options.sessionMode !== 'new') {
      for (const agent of ctx.agents.list()) requestDrive(stateFor(agent))
    } else if (primary && options.startOnMount) {
      // Fresh-session queues require a click. Only a clean lab may opt in.
      void enqueue(async () => {
        await ensureState()
        const record = progress.queue
        if (stopped || !record.lab || record.userPaused || record.lab.reason || record.inFlight || record.reservation) return
        paused = false
        await driveChain()
        await writeMirror()
      }, true)
    }

    if (options.sessionMode === 'new') {
      ctx.inject(['sessionPersistence'], scope => {
        void enqueue(() => reconcileLegacy(scope.sessionPersistence))
      })
    }


    yield async () => {
      const waits = []
      stopped = true
      waits.push(serial)
      for (const state of states.values()) {
        state.stopping = true
        const attempt = state.attempt
        if (attempt !== undefined && attempt.phase !== 'admitted' && state.agent.status === 'running') {
          state.agent.cancel({ kind: 'parent' })
          waits.push(state.agent.whenIdle())
        }
        if (state.run !== undefined) waits.push(state.run)
      }
      await Promise.allSettled(waits)
      states.clear()
    }
  }, 'auto-round lifecycle')

  const respond = ({ status, value }) => Response.json(value, { status })
  return {
    snapshot: buildSnapshot, mirror: () => enqueue(writeMirror),
    configureLab: body => enqueue(() => configureLab(body)),
    busy: () => Boolean(active) || pendingDrives > 0,
    control: body => handleControl(body).then(respond),
    remove: index => handleDeleteTask(index).then(respond),
    async add(body) {
      const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : ''
      if (!prompt) throw new Error('prompt is required')
      const title = typeof body.title === 'string' && body.title.trim()
        ? body.title.trim() : prompt.split('\n')[0].slice(0, 60)
      return { ok: true, count: await enqueue(() => savePrompt(prompt, title)) }
    }
  }
}

export { Config, apply, inject, name, readConfigValue, buildRoundMessage, normalizeTasks, resolveOptions, SOURCE_KIND }

export function parseIdeas(source) {
  const rows = new Map()
  let table = false
  let found = false
  let fenced = false
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*(?:\x60{3}|~~~)/.test(line)) fenced = !fenced
    if (fenced || !/^\s*\|/.test(line)) { table = false; continue }
    const [, key, state, description] = line.split('|').map(cell => cell.trim())
    if (/^(ID|编号)$/i.test(key)) {
      table = /^(状态|status)$/i.test(state)
      if (table) found = true
      continue
    }
    if (!table || !/^#?\d+[a-z]?$/i.test(key)) continue
    const id = key.replace(/^#/, '').toLowerCase()
    if (rows.has(id)) throw new Error('BACKLOG.md 编号重复 #' + id)
    const status = (state ?? '').replace(/[*_\x60]/g, '').trim()
    rows.set(id, {
      id, status, title: description?.split('。')[0].slice(0, 60) || '科研任务',
      pending: /^pending(?:$|[（(\s])/i.test(status),
      done: /^done(?:$|[（(\s])/i.test(status)
    })
  }
  if (!found) throw new Error('BACKLOG.md 缺少 ID 和状态表头。')
  return [...rows.values()].sort((a,b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
}
