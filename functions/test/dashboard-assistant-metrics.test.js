'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { executeTool } = require('../src/assistant/tools')

const query = (metricKey, metrics, series = [], args = {}) => executeTool('query_dashboard', {
  metricKey,
  startDate: '2026-01-01',
  endDate: '2026-02-28',
  ...args
}, {
  user: { role: 'super admin' },
  runDashboardQuery: async () => ({ metrics, seriesByDimension: { [args.dimension || 'month']: series } })
})

test('counts preserve the numeric total and dimension', async () => {
  const result = await query('anc_clients', { anc: { clients: 7 } }, [
    { label: 'A', metrics: { anc: { clients: 5 } } },
    { label: 'B', metrics: { anc: { clients: 2 } } }
  ], { dimension: 'facility', chart: 'donut', township: 'Pyinmana' })
  assert.equal(result.value, 7)
  assert.match(result.summary, /for Pyinmana, .*: 7\./)
  assert.deepEqual(result.groups.map((group) => group.count), [5, 2])
  assert.equal(result.chart.type, 'donut')
})

test('percentages use the overall denominator and each group’s own denominator', async () => {
  const result = await query('anc_hiv_reactive', { anc: { pmtctReactive: 2, hivTested: 6, clients: 20 } }, [
    { label: 'A', metrics: { anc: { pmtctReactive: 2, hivTested: 4 } } },
    { label: 'B', metrics: { anc: { hivTested: 2 } } },
    { label: 'C', metrics: {} }
  ], { dimension: 'facility', chart: 'donut' })
  assert.equal(result.value, 33.3)
  assert.match(result.summary, /33\.3%/)
  assert.match(result.summary, /omitted: 1/)
  assert.equal(result.chart.type, 'bar')
  assert.match(result.chart.title, /%/)
  assert.deepEqual(result.groups, [
    { label: 'A', count: 50, percent: null },
    { label: 'B', count: 0, percent: null }
  ])
})

test('averages report visits per client and grams, not percentages or numerator totals', async () => {
  const visits = await query('average_pnc_visits', { pnc: { visits: 11, clients: 3 } }, [
    { label: 'Jan', metrics: { pnc: { visits: 6, clients: 2 } } }
  ], { chart: 'donut' })
  assert.equal(visits.value, 3.7)
  assert.match(visits.summary, /3\.7 visits per client/)
  assert.equal(visits.groups[0].count, 3)
  assert.equal(visits.chart.type, 'trend')

  const weights = (totalGainGrams, babiesWithTwoWeights) => ({
    newborn: { kmcWeightGain: { totalGainGrams, babiesWithTwoWeights } }
  })
  const gain = await query('kmc_weight_gain', weights(109, 2), [
    { label: 'Jan', metrics: weights(-13, 1) }
  ])
  assert.equal(gain.value, 55)
  assert.match(gain.summary, /55 g\b/)
  assert.equal(gain.groups[0].count, -13)
})

test('missing, zero or invalid denominators are unavailable, not zero', async () => {
  for (const clients of [undefined, null, '', 0, -1, Infinity, 'invalid']) {
    const metrics = { pnc: { visits: 9, clients } }
    const result = await query('average_pnc_visits', metrics, [{ label: 'Jan', metrics }])
    assert.equal(result.value, null)
    assert.match(result.summary, /unavailable/i)
    assert.deepEqual(result.groups, [])
    assert.equal(result.chart, null)
  }
})

test('map metrics chart categories by default and sum categories for requested dimensions', async () => {
  const metrics = { delivery: { modes: { Vaginal: 3, Caesarean: 2 } } }
  const result = await query('delivery_mode', metrics)
  assert.equal(result.value, 5)
  assert.match(result.summary, /5 category entries/)
  assert.equal(result.chart.dimension, 'category')
  assert.equal(result.chart.type, 'donut')
  assert.deepEqual(result.groups, [
    { label: 'Vaginal', count: 3, percent: null },
    { label: 'Caesarean', count: 2, percent: null }
  ])
  const byTownship = await query('delivery_mode', metrics, [
    { label: 'Pyinmana', metrics },
    { label: 'Other', metrics: {} }
  ], { dimension: 'township' })
  assert.equal(byTownship.chart.dimension, 'township')
  assert.deepEqual(byTownship.groups.map((group) => group.count), [5, 0])
})

test('only registered metric keys are accepted', async () => {
  await assert.rejects(query('toString', {}), { code: 'invalid-argument' })
})
