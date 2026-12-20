import assert from 'node:assert/strict'
import test from 'node:test'
import {
  INR_MODEL_DESIGN, generateMetricProfile, guessUnit, inferProfile, normalizeProfile,
  observedSummary, parseProfileJson, readResearchDigest,
} from '../profile.js'

const inrLab = {
  id: 'aa2a9563-7f6b-41bc-adc2-0fd6ac978817',
  name: 'INR 无损图像表示与压缩',
  goal: '在独立解码逐像素无损的前提下，降低 INR 单图存储字节与端到端耗时，验证跨图可复现性。',
  prompt: '按协议逐项验收。',
}
const inrResults = [
  { phase: 'experiment', metrics: { T_total_s: 41.2, decode_process_s: 3.8, model_bytes: 524288, encoded_wrong: 0, leaves_zero_error: 132, historical_adopted: false } },
  { phase: 'experiment', metrics: { T_total_s: 38.4, decode_process_s: 3.5, model_bytes: 491520, encoded_wrong: 0, leaves_zero_error: 140, speedup_pct: 6.8, fp16_leaves: 12, passed: true } },
]

test('INR lab infers the lossless INR preset with its own dimensions and model design', () => {
  const profile = inferProfile(inrLab, inrResults)
  assert.equal(profile.kind, 'inr')
  assert.equal(profile.source, 'preset')
  assert.equal(profile.chart.metric, 'T_total_s')
  assert.equal(profile.primary, 'T_total_s')
  assert.deepEqual(profile.dimensions.map(d => d.title), ['耗时与加速', '存储与体积', '无损与逐位一致'])
  const keys = profile.metrics.map(m => m.key)
  for (const key of ['T_total_s', 'model_bytes', 'encoded_wrong', 'speedup_pct', 'fp16_leaves', 'historical_adopted']) {
    assert.ok(keys.includes(key), key)
  }
  // No EEG metrics leak into an INR task.
  for (const key of ['hier_mean_acc', 'graz_t_run5', 'accuracy', 'improved']) assert.ok(!keys.includes(key), key)
  assert.equal(profile.modelDesign.title, '无损 INR 模型设计')
  assert.equal(profile.modelDesign.stages.length, 4)
  assert.ok(profile.modelDesign.checkpoints.some(c => c.includes('逐像素')))
  assert.equal(profile.metrics.find(m => m.key === 'T_total_s').unit, 's')
  assert.equal(profile.metrics.find(m => m.key === 'model_bytes').unit, 'B')
  assert.equal(profile.metrics.find(m => m.key === 'T_total_s').better, 'lower')
})

test('EEG context stays on the legacy preset with no INR or generic metrics', () => {
  const profile = inferProfile({ name: '脑机接口科研', goal: '运动想象 EEG 解码' }, inrResults)
  assert.equal(profile.kind, 'eeg')
  assert.equal(profile.metrics.length, 0)
  assert.equal(profile.modelDesign, null)
  // Even an EEG-named lab with only EEG metrics is recognized as EEG.
  const old = inferProfile({ name: '实验室任务', goal: '' }, [{ phase: 'experiment', metrics: { hier_mean_acc: 0.7 } }])
  assert.equal(old.kind, 'eeg')
})

test('generic task derives metrics, dimensions and primary from recorded numbers only', () => {
  const profile = inferProfile({ name: '合成数据检测', goal: '比较 F1' }, [
    { phase: 'experiment', metrics: { f1_score: 0.81, passed: true, note: 'x' } },
    { phase: 'experiment', metrics: { f1_score: 0.83, passed: false } },
    { phase: 'review', metrics: { ignored_phase: 999 } },
  ])
  assert.equal(profile.kind, 'generic')
  assert.equal(profile.source, 'heuristic')
  assert.deepEqual(profile.metrics.map(m => m.key), ['f1_score', 'passed'])
  assert.equal(profile.primary, 'f1_score')
  assert.equal(profile.metrics.find(m => m.key === 'passed').unit, 'bool')
  assert.deepEqual(profile.dimensions.map(d => d.title), ['任务指标'])
  assert.equal(profile.modelDesign, null)
  const empty = inferProfile({ name: '新任务', goal: '' }, [])
  assert.equal(empty.metrics.length, 0)
  assert.equal(empty.primary, null)
  assert.equal(guessUnit('model_bytes'), 'B')
  assert.equal(guessUnit('elapsed_ms'), 'ms')
  assert.equal(guessUnit('T_total_s'), 's')
})

test('normalizeProfile sanitizes untrusted input, dedupes, caps and repairs dimensions', () => {
  assert.equal(normalizeProfile(null), null)
  assert.equal(normalizeProfile([]), null)
  const profile = normalizeProfile({
    kind: 'weird', label: '  测试任务  ', primary: 'missing', source: 'llm',
    metrics: [
      { key: 'bad key', label: 'x' },
      { key: 'alpha', label: '甲', unit: 's', better: 'lower', dimension: 'd1' },
      { key: 'alpha', label: '重复' },
      { key: 'beta', label: '乙', unit: 'nonsense', better: 'nonsense', dimension: 'd2' },
      ...Array.from({ length: 20 }, (_, i) => ({ key: 'extra_' + i, dimension: 'd1' })),
    ],
    dimensions: [{ id: 'd1', title: '维度一' }, { id: 'd1', title: '重复' }, { id: 'd2', title: '维度二' }],
    chart: { metric: 'unknown', title: '' },
    modelDesign: { title: '设计', stages: [{ name: '阶段', detail: '细节' }, { name: '', detail: 'skip' }], checkpoints: ['检查'] },
  }, { observedKeys: new Set(['beta']) })
  assert.equal(profile.kind, 'generic')
  assert.equal(profile.label, '测试任务')
  assert.equal(profile.metrics.length, 14)
  assert.equal(profile.metrics[0].key, 'alpha')
  assert.equal(profile.metrics[0].unit, 's')
  assert.equal(profile.metrics[1].unit, 'number')
  assert.equal(profile.metrics[1].better, 'none')
  // primary falls back to the first observed metric, chart metric follows primary
  assert.equal(profile.primary, 'beta')
  assert.equal(profile.chart.metric, 'beta')
  assert.deepEqual(profile.dimensions.map(d => d.id), ['d1', 'd2'])
  assert.equal(profile.modelDesign.stages.length, 1)
  assert.deepEqual(profile.modelDesign.checkpoints, ['检查'])
})

test('parseProfileJson tolerates fences and prose but rejects invalid output', () => {
  assert.deepEqual(parseProfileJson('```json\n{"kind":"inr","metrics":[]}\n```'), { kind: 'inr', metrics: [] })
  assert.deepEqual(parseProfileJson('说明文字\n{"a":1}\n结束'), { a: 1 })
  assert.equal(parseProfileJson('not json'), null)
  assert.equal(parseProfileJson(null), null)
})

test('observedSummary counts numeric and boolean metric occurrences', () => {
  const summary = observedSummary([
    ...inrResults,
    { phase: 'review', metrics: { T_total_s: 999, passed: true } },
  ])
  assert.equal(summary[0].key, 'T_total_s')
  assert.equal(summary[0].count, 2)
  assert.equal(summary.find(s => s.key === 'passed').count, 1)
  assert.equal(summary.find(s => s.key === 'encoded_wrong').sample, 0)
})

test('readResearchDigest joins available docs and tolerates a missing directory', async () => {
  const missing = await readResearchDigest('D:/definitely-not-here', '.')
  assert.equal(missing, '')
  assert.equal(await readResearchDigest('', ''), '')
})

test('generateMetricProfile falls back to deterministic inference without a model service', async () => {
  const generated = await generateMetricProfile({ get: () => undefined }, inrLab, { results: inrResults })
  assert.equal(generated.source, 'preset')
  assert.equal(generated.profile.kind, 'inr')
  assert.equal(generated.profile.chart.metric, 'T_total_s')

  const generic = await generateMetricProfile({ get: () => undefined }, { name: '一般任务', goal: '' }, { results: [] })
  assert.equal(generic.source, 'heuristic')
  assert.equal(generic.error, '模型服务不可用')
  assert.equal(generic.profile.kind, 'generic')
})

test('generateMetricProfile uses the model JSON and keeps all observed metrics', async () => {
  const requests = []
  const llm = {
    listProviders: () => [],
    async *stream(options) {
      requests.push(options)
      const answer = {
        kind: 'inr', label: '无损 INR 压缩', summary: '逐像素无损压缩，优化字节与耗时。',
        primary: 'bytes_per_image', chart: { metric: 'bytes_per_image', title: '单图字节', note: '越低越好' },
        dimensions: [
          { id: 'size', title: '压缩体积', hint: '单图字节' },
          { id: 'fidelity', title: '无损性', hint: '零误差' },
        ],
        metrics: [
          { key: 'bytes_per_image', label: '单图字节', unit: 'B', better: 'lower', dimension: 'size' },
          { key: 'zero_error', label: '零误差', unit: 'bool', better: 'higher', dimension: 'fidelity' },
        ],
        modelDesign: { title: 'INR 编解码', summary: '训练 + 独立解码', stages: [{ name: '训练', detail: '拟合单图' }], checkpoints: ['逐像素零差'] },
      }
      yield { type: 'reasoning-delta', text: 'ignore' }
      yield { type: 'text-delta', text: '```json\n' + JSON.stringify(answer) + '\n```' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ctx = {
    get: key => key === 'llm' ? llm : key === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'local', model: 'deepseek-chat' }) } : undefined,
    logger: { warn: () => {} },
  }
  const generated = await generateMetricProfile(ctx, inrLab, { results: inrResults })
  assert.equal(generated.source, 'llm')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].provider, 'local')
  assert.equal(requests[0].model, 'deepseek-chat')
  assert.match(requests[0].messages[0].content[0].text, /INR 无损图像表示与压缩/)
  assert.match(requests[0].messages[0].content[0].text, /T_total_s（出现 2 次/)
  assert.equal(generated.profile.kind, 'inr')
  assert.equal(generated.profile.source, 'llm')
  assert.equal(generated.profile.label, '无损 INR 压缩')
  assert.equal(generated.profile.chart.metric, 'bytes_per_image')
  assert.equal(generated.profile.modelDesign.title, 'INR 编解码')
  // Model-declared metrics are normalised; observed keys missing from the model answer are appended.
  const keys = generated.profile.metrics.map(m => m.key)
  assert.ok(keys.includes('bytes_per_image') && keys.includes('zero_error'))
  for (const key of ['T_total_s', 'model_bytes', 'encoded_wrong', 'passed']) assert.ok(keys.includes(key), key)
  const other = generated.profile.dimensions.find(d => d.id === 'other')
  assert.ok(other)
  assert.ok(generated.profile.metrics.filter(m => m.dimension === 'other').every(m => m.key in inrResults[0].metrics || m.key in inrResults[1].metrics))
})

test('generateMetricProfile falls back with a warning when the model errors or returns garbage', async () => {
  for (const mode of ['garbage', 'error-kind', 'throw']) {
    const llm = {
      async *stream() {
        if (mode === 'throw') throw new Error('network down')
        if (mode === 'error-kind') { yield { type: 'finish', reason: { kind: 'error', failure: { message: 'quota exceeded' } } }; return }
        yield { type: 'text-delta', text: '这不是 JSON' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }
    const warnings = []
    const ctx = {
      get: key => key === 'llm' ? llm : key === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'p', model: 'm' }) } : undefined,
      logger: { warn: text => warnings.push(text) },
    }
    const generated = await generateMetricProfile(ctx, inrLab, { results: inrResults })
    assert.equal(generated.source, 'preset', mode)
    assert.equal(generated.profile.kind, 'inr', mode)
    assert.ok(generated.error, mode)
    assert.ok(warnings.length >= 1, mode)
  }
})

test('generateMetricProfile never calls the model for EEG labs', async () => {
  let called = 0
  const llm = { async *stream() { called++; yield { type: 'text-delta', text: '{}' } } }
  const ctx = { get: key => key === 'llm' ? llm : undefined, logger: { warn: () => {} } }
  const generated = await generateMetricProfile(ctx, { name: '脑机接口科研', goal: 'EEG 运动想象' }, { results: [] })
  assert.equal(called, 0)
  assert.equal(generated.source, 'preset')
  assert.equal(generated.profile.kind, 'eeg')
})
