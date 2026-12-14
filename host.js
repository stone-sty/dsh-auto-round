/** Host persistence shared by all queues. Keep the existing files readable by
 * offline tools. The DSH storage domain is isolated from the Schedule service.
 */
import { createHash } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { approvalForPermission, normalizePermission } from './research.js'

const snapshotSchema = {
  parse(value) {
    if (value?.version !== 1 || typeof value.json !== 'string') throw new Error('Invalid auto-round snapshot')
    JSON.parse(value.json)
    return value
  }
}

export const domainSpec = {
  name: 'auto_round', version: 1,
  tables: { snapshots: { valueSchema: snapshotSchema } }
}

export function createStorage(ctx, readJson, writeJson, discardSql) {
  const service = ctx.get('storageDomain')
  let opening
  let pending = Promise.resolve()
  const key = path => createHash('sha256').update(path).digest('hex')
  const table = async () => {
    if (!service) return
    opening ??= service.open(domainSpec).catch(error => {
      opening = undefined
      throw error
    })
    return (await opening).table('snapshots')
  }
  if (service) ctx.effect(() => async () => {
    await pending
    if (opening) await (await opening).close()
  })
  return {
    // Called only for the fresh UUID of a failed project creation.
    async discard(path) {
      await pending
      discardSql?.(path)
      await rm(path, { force: true })
      if (service) await (await table()).delete(key(path))
    },
    async read(path) {
      await pending
      const file = await readJson(path)
      if (file !== undefined || !service) return file
      await pending
      const record = (await table()).get(key(path))
      if (record === undefined) return
      const restored = JSON.parse(snapshotSchema.parse(record).json)
      ctx.logger.info('auto-round: recovered missing local state from DSH storage')
      await writeJson(path, restored)
      return restored
    },
    write(path, value) {
      const json = JSON.stringify(value)
      const operation = pending.then(async () => {
        await writeJson(path, JSON.parse(json))
        if (!service) return
        try {
          await (await table()).put(key(path), { version: 1, json })
        } catch (error) {
          ctx.logger.warn('auto-round: DSH snapshot failed, local state saved: ' + error.message)
        }
      })
      pending = operation.catch(() => {})
      return operation
    }
  }
}

/**
 * Pin one permission choice on a freshly created Session.
 *
 * The two knob events are the canonical write path used by
 * `dsh-sandbox-policy` and `dsh-user-approval`: execution folds them per
 * Session and replay keeps the last value, so a restart cannot lose the
 * choice. Nothing is written for an existing Session — those keep whatever the
 * user or its preset already recorded.
 * @param agent - the live Agent whose Session receives the choice.
 * @param mode - sandbox mode from the project's stored permission.
 */
export function applyPermission(agent, mode) {
  const session = agent?.session
  if (!session?.append) return
  const permission = normalizePermission(mode)
  session.append('sandbox/mode', { mode: permission })
  session.append('approval/policy', { policy: approvalForPermission(permission) })
}

/** Check the route before reserving an id so unavailable models remain editable. */
export async function checkSessionPreferences(ctx, { modelSelection, teamEnabled } = {}) {
  if (teamEnabled !== undefined && !ctx.get('agentTeams')?.setEnabled) throw new Error('DSH 智能体团队服务不可用。')
  if (!modelSelection) return
  const llm = ctx.get('llm')
  if (!llm?.resolveCallConfig || (llm.isModelInCatalog &&
      !await llm.isModelInCatalog(modelSelection.provider, modelSelection.model))) {
    throw new Error('任务所选模型不可用，请在科研设置中重新选择。')
  }
  await llm.resolveCallConfig(modelSelection)
}

/** Reserve, activate and attach a session before submitting a task. */
export async function activate(ctx, id, options, create, attach = create) {
  const controller = ctx.get('sessionController')
  if (!controller?.resolveAgent) throw new Error('DSH 会话服务尚未就绪')
  const resolve = async () => {
    const result = await controller.resolveAgent(id)
    if (result.error) throw result.error
    if (result.agent?.session?.id !== id) throw new Error('DSH 返回了不匹配的会话')
    return result.agent
  }
  const resolveTarget = () => typeof ctx.waterfall === 'function'
    ? ctx.waterfall('schedule/resolve-agent', id, resolve) : resolve()
  const { modelSelection, teamEnabled } = options
  const teams = attach && teamEnabled !== undefined ? ctx.get('agentTeams') : null
  if (attach && teamEnabled !== undefined && !teams?.setEnabled) throw new Error('DSH 智能体团队服务不可用。')
  if (create) {
    await controller.create({
      sessionId: id,
      ...(options.sessionCwd ? { cwd: options.sessionCwd } : {}),
      ...(options.sessionPreset ? { agentPreset: options.sessionPreset } : {})
    })
  }
  const agent = await resolveTarget()
  if (!agent || agent.session?.id !== id) throw new Error('无法激活目标对话')
  if (create && options.sessionPermission) applyPermission(agent, options.sessionPermission)
  // Also restore a reserved, still-empty session after a failed first delivery.
  // The public selectModel RPC additionally saves the global default.
  if (attach && (modelSelection || teams)) {
    if (agent.status === 'running' || agent.session.events?.some?.(e => e.type === 'user/message') ||
        agent.session.surface?.nodes?.length || agent.inbox?.nextTurn?.length) throw new Error('预留对话已在使用，无法修改会话设置。')
    if (modelSelection) {
      if (agent.model?.select) agent.model.select(modelSelection)
      else if (controller.agents?.selectForNextRequest) controller.agents.selectForNextRequest(agent, modelSelection)
      else throw new Error('当前 DSH 版本无法为独立会话选择模型。')
    }
    if (teams) await teams.setEnabled(agent, teamEnabled)
  }
  if (attach && options.sessionCwd) {
    const registry = ctx.get('workspaceRegistry')
    const workspace = await registry?.resolveByPath?.(options.sessionCwd)
    await workspace?.attachSession(id)
  }
  return agent
}

export function addReceipt(record, run, message, title) {
  const receipt = {
    index: run.index, sessionId: run.sessionId, messageId: message.id,
    title, prompt: message.content[0].text, startedAt: new Date().toISOString(),
    status: 'sending', continued: Boolean(run.continued)
  }
  record.receipts = [...(record.receipts ?? []), receipt].slice(-200)
  return receipt
}

export function finishReceipt(run, status, reason) {
  if (!run?.receipt) return
  Object.assign(run.receipt, { status, reason, endedAt: new Date().toISOString() })
}
