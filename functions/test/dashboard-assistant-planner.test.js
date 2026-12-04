'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { fillToolArgs, planQuestion } = require('../src/assistant/plan')

// Already March 1 in Myanmar: verifies local day and leap-year month boundaries.
const now = new Date('2024-02-29T18:00:00Z')
const context = { facilityCode: '007', township: 'Tatkon', startDate: '2021-05-01', endDate: '2021-05-31' }
const plan = (question) => planQuestion(question, context, now)
const allTime = { region: 'Nay Pyi Taw', startDate: '2000-01-01', endDate: '2024-03-01', periodMode: 'all_time' }

test('ordinary registration questions use a verified split without inheriting dashboard filters', () => {
  for (const question of [
    'အမေ ဘယ်နှစ်ယောက် ကလေးဘယ်နှစ်ယောက်လဲ',
    'မိခင်နဲ့ကလေး အရေအတွက် ပြပါ',
    'How many mothers and how many babies are registered?',
    'Mother vs baby breakdown',
    'How many babies?',
    'Registered mothers'
  ]) {
    assert.deepEqual(plan(question), {
      name: 'query_dashboard',
      args: { metricKey: 'registration_split', chart: 'donut', ...allTime }
    }, question)
  }
})

test('named hospital overrides unrelated dashboard context for both languages', () => {
  for (const question of [
    'How many mothers and babies at Pyinmana General Hospital?',
    'Pyinmana General Hospital မှာ အမေ ဘယ်နှစ်ယောက် ကလေးဘယ်နှစ်ယောက်လဲ'
  ]) {
    const { args } = plan(question)
    assert.equal(args.metricKey, 'registration_split')
    assert.equal(args.facilityName, 'Pyinmana General Hospital (200 Bedded)')
    assert.equal(args.region, undefined)
    assert.equal(args.periodMode, 'all_time')
  }
})

test('ANC services, distinct ANC clients, delivery totals and chart dimensions are separate intents', () => {
  for (const [question, key, dimension, chart] of [
    ['Chart ANC visits by facility', 'anc_visits', 'facility', 'bar'],
    ['ANC ဘယ်နှစ်ကြိမ်ရှိလဲ', 'anc_visits', 'month', 'trend'],
    ['Chart ANC clients by month', 'anc_clients', 'month', 'trend'],
    ['How many ANC cases have we had this year?', 'anc_clients', 'month', 'trend'],
    ['How many patients have completed delivery in November?', 'delivery_total', 'month', 'trend'],
    ['ANC ဘယ်လိုရှိသလဲ', 'anc_clients', 'month', 'trend'],
    ['Show total deliveries by facility', 'delivery_total', 'facility', 'bar'],
    ['မွေးဖွားမှု လစဉ် ဇယားပြပါ', 'delivery_total', 'month', 'trend'],
    ['Chart registrations by facility', 'total_clients', 'facility', 'bar']
  ]) {
    const { args } = plan(question)
    assert.deepEqual([args.metricKey, args.dimension, args.chart], [key, dimension, chart], question)
  }
})

test('calendar periods use Myanmar dates and explicit scope is preserved', () => {
  for (const [period, start, end] of [
    ['this month', '2024-03-01', '2024-03-01'],
    ['last month', '2024-02-01', '2024-02-29'],
    ['ဒီနှစ်', '2024-01-01', '2024-03-01'],
    ['မနှစ်က', '2023-01-01', '2023-12-31'],
    ['last year', '2023-01-01', '2023-12-31'],
    ['in 2022', '2022-01-01', '2022-12-31'],
    ['in January 2023', '2023-01-01', '2023-01-31'],
    ['၂၀၂၂ ခုနှစ်', '2022-01-01', '2022-12-31'],
    ['from 2023-04-04 to 2023-05-12', '2023-04-04', '2023-05-12'],
    ['this period', context.startDate, context.endDate]
  ]) {
    const { args } = plan(`ANC visits at this facility ${period}`)
    assert.deepEqual([args.startDate, args.endDate, args.periodMode, args.facilityCode], [start, end, 'months', '007'], period)
  }
  assert.equal(plan('ANC visits in Pyinmana Township').args.township, 'Pyinmana')
})

test('clinical qualifiers, extra metrics and unsupported chart comparisons are not silently dropped', () => {
  for (const question of [
    'How many ANC clients tested HIV positive?',
    'ANC visits for high-risk mothers',
    'How many babies were referred?',
    'How many patients have goiter and diabetes?',
    'How many institutional deliveries?',
    'ANC visits versus ANC clients',
    'Total deliveries by facility and by month',
    'Show mother and baby deaths',
    'ကလေးသေဆုံးမှု ဘယ်နှစ်ယောက်လဲ'
  ]) assert.equal(plan(question), null, question)
})

test('unknown or missing places and periods cannot execute region-wide or all-time queries', () => {
  for (const question of [
    'ANC visits at Atlantis Hospital', 'ANC visits in Atlantis', 'deliveries in the unknown district',
    'ANC visits last quarter', 'ANC since 2023', 'ANC at this hospital',
    'ANC this period', 'ANC in 2024-02-30', 'ANC at Sin Thay SRHC', 'ANC this month and last month'
  ]) {
    const run = () => planQuestion(question, {}, now) ||
      fillToolArgs('query_dashboard', { metricKey: 'anc_clients' }, {}, question, now)
    assert.throws(run, { code: 'invalid-argument' }, question)
  }
})

test('scope is derived from the question even when model supplies contradictory date and location filters', () => {
  const invented = { metricKey: 'early_anc', facilityCode: '999', facilityName: 'Other', region: 'Yangon', township: 'Other', startDate: '1900-01-01', endDate: '2022-01-01', periodMode: 'months' }
  assert.deepEqual(fillToolArgs('query_dashboard', invented, context, 'Show early ANC', now), { metricKey: 'early_anc', ...allTime })
  assert.deepEqual(fillToolArgs('query_dashboard', invented, context, 'Early ANC last month at this facility', now), {
    metricKey: 'early_anc', facilityCode: '007', startDate: '2024-02-01', endDate: '2024-02-29', periodMode: 'months'
  })
  assert.deepEqual(fillToolArgs('count_records', { ...invented, collection: 'patients' }, context, 'How many patients?', now), {
    metricKey: 'early_anc', collection: 'patients', region: 'Nay Pyi Taw'
  })
})
