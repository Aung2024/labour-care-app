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
