'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { answerQuestion } = require('../src/assistant/ask')

test('one aggregate read answers the Burmese registration split without a patient scan or model call', async () => {
  let reads = 0
  const result = await answerQuestion({
    user: { uid: 'demo', role: 'super admin' },
    question: 'အမေ ဘယ်နှစ်ယောက် ကလေးဘယ်နှစ်ယောက်လဲ',
    runDashboardQuery: async (_, filters) => {
      reads++
      assert.equal(filters.region, 'Nay Pyi Taw')
      assert.equal(filters.periodMode, 'all_time')
      return { metrics: { registration: { mothers: 11, babies: 6, total: 14 } } }
    }
  })
  assert.equal(reads, 1)
  assert.equal(result.value, null)
  assert.deepEqual(result.groups.map(g => g.count), [11, 6])
  assert.match(result.answer, /မိခင် 11 ဦး၊ ကလေး 6 ဦး/)
  assert.equal(result.chart.type, 'donut')
})

test('a provider sentence with no database result never becomes a reported number', async () => {
  const result = await answerQuestion({
    question: 'Tell me the iron coverage',
    generate: async () => ({ candidates: [{ content: { parts: [{ text: 'It is 99%.' }] } }] })
  })
  assert.match(result.answer, /could not verify/)
  assert.doesNotMatch(result.answer, /99/)
})

test('TB demo uses the registered ANC numerator for headcount and denominator only for percentages', async () => {
  for (const [question, value, barValue] of [
    ['TB ဖြစ်နေတဲ့ မေမေ ဘယ်နှစ်ယောက်ရှိလဲ', 3, 1],
    ['တီဘီရောဂါရှိတဲ့ မိခင် ဘယ်နှစ်ဦးရှိသလဲ', 3, 1],
    ['How many ANC clients were flagged for TB?', 3, 1],
    ['What percentage of mothers have TB?', 15, 25]
  ]) {
    let queries = 0
    const result = await answerQuestion({
      question, context: { facilityCode: '007' }, runDashboardQuery: async (_, filters) => {
        queries++
        assert.equal(filters.region, 'Nay Pyi Taw')
        assert.equal(filters.facilityCode, '')
        assert.equal(filters.periodMode, 'all_time')
        return { metrics: { anc: { tb: 3, clients: 20 } }, seriesByDimension: {
          month: [{ label: '2026-03', metrics: { anc: { tb: 1, clients: 4 } } }]
        } }
      }
    })
    assert.equal(queries, 1)
    assert.equal(result.value, value, question)
    assert.equal(result.groups[0].count, barValue)
    assert.match(result.answer, /not a confirmed TB diagnosis|တီဘီအတည်ပြုလူနာဦးရေ မဟုတ်/)
  }
})

test('TB answer preserves named geography and time; unsupported qualifiers never get a proxy count', async () => {
  await answerQuestion({ question: 'Count mothers with TB at Pyinmana General Hospital last month', runDashboardQuery: async (_, filters) => {
    assert.equal(filters.facilityCode, '007')
    assert.equal(filters.periodMode, 'months')
    return { metrics: { anc: {} } }
  } })
  for (const question of ['Count confirmed TB cases', 'How many babies have TB?', 'How many mothers tested negative for TB?', 'TB ကုသမှုခံယူနေတဲ့ မိခင် ဘယ်နှစ်ဦးရှိလဲ']) {
    await assert.rejects(() => answerQuestion({ question }), /confirmed TB diagnoses|တီဘီအတည်ပြု/)
  }
})
