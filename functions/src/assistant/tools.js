'use strict'

const { metricByKey } = require('../analytics/v4-registry')
const { resolveFacilityCode, facilityName } = require('./facilities')
const {
  READ_TOOLS,
  CHART_TYPES,
  CHART_DIMENSIONS,
  PATIENT_PUBLIC_FIELDS,
  USER_PUBLIC_FIELDS,
  fieldSpec,
  collectionSpec,
  isDeniedField
} = require('./schema-catalog')

const FIND_LIMIT = 20
const PATIENT_SCAN_CAP = 500
const VISIT_SCAN_CAP = 2000
const VISITS_PER_PATIENT = 40
const BLANK = '(blank)'

class ToolError extends Error {
  constructor (code, message) {
    super(message)
    this.code = code
  }
}

const text = (value) => String(value || '').trim()

const valueAt = (source, path) => String(path || '')
  .split('.')
  .filter(Boolean)
  .reduce((item, key) => (item == null ? undefined : item[key]), source)

const isDeleted = (row) => !!(row && (row.deleted === true || row.isDeleted === true))

const patientLabel = (row) => row.name || row.patient_name || row.patientName || row.patient_id || row.patientId || row.id || ''

const publicCopy = (row, allow) => {
  const output = {}
  allow.forEach((key) => {
    if (isDeniedField(key) || row[key] === undefined) return
    output[key] = row[key]
  })
  return output
}

const assertReadTool = (name) => {
  if (!READ_TOOLS.includes(name)) {
    throw new ToolError('permission-denied', 'That action is not available. The assistant can only read data.')
  }
}

const scoped = (args) => !!(
  text(args.facilityCode) ||
  text(args.facilityName) ||
  text(args.township) ||
  text(args.region) ||
  (text(args.startDate) && text(args.endDate)) ||
  text(args.patientId)
)

const assertScope = (args) => {
  if (!scoped(args)) {
    throw new ToolError(
      'invalid-argument',
      'Add a facility, township, region, or date range before grouping records.'
    )
  }
}

const applyFacility = (args) => {
  const raw = text(args.facilityCode || args.facilityName)
  if (!raw) return { ...args, facilityCode: '' }
  const code = resolveFacilityCode(raw)
  if (!code) {
    throw new ToolError('invalid-argument', 'Unknown facility. Use a facility code or the full facility name.')
  }
  return { ...args, facilityCode: code }
}

const normalizeArgs = (args) => {
  const next = applyFacility(args || {})
  if (next.approved === undefined || next.approved === null || next.approved === '') return next
  const flag = String(next.approved).trim().toLowerCase()
  return { ...next, approved: flag === 'true' || flag === 'yes' ? 'true' : 'false' }
}

const inDateRange = (value, start, end) => {
  const date = text(value).slice(0, 10)
  if (!start && !end) return true
  if (!date) return false
  if (start && date < start) return false
  if (end && date > end) return false
  return true
}

const tally = (rows, fieldName, knownValues) => {
  const counts = new Map()
  ;(knownValues || []).forEach((value) => counts.set(value, 0))
  rows.forEach((row) => {
    const raw = row[fieldName]
    const label = raw === undefined || raw === null || text(raw) === '' ? BLANK : String(raw)
    counts.set(label, (counts.get(label) || 0) + 1)
  })
  const groups = Array.from(counts.entries()).map(([label, count]) => ({ label, count }))
  const answered = groups
    .filter((group) => group.label !== BLANK)
    .reduce((sum, group) => sum + group.count, 0)
  return groups.map((group) => ({
    label: group.label,
    count: group.count,
    percent: group.label === BLANK || !answered
      ? null
      : Math.round((group.count / answered) * 1000) / 10
  }))
}

const chartFor = (requested, fallback) => {
  const type = text(requested || fallback)
  if (!CHART_TYPES.includes(type)) {
    throw new ToolError('invalid-argument', 'Chart type must be bar, donut, or trend.')
  }
  return type
}

const summaryFromGroups = (label, groups, partial) => {
  const answered = groups.filter((group) => group.label !== BLANK)
  const parts = answered.map((group) => {
    const percent = group.percent == null ? '' : ` (${group.percent}%)`
    return `${group.label}: ${group.count}${percent}`
  })
  const blank = groups.find((group) => group.label === BLANK)
  const blankText = blank && blank.count ? ` ${blank.count} records have no answer.` : ''
  const partialText = partial ? ' This result is partial because the read limit was reached.' : ''
  return `${label}: ${parts.join(', ') || 'no answered values'}.${blankText}${partialText}`
}

async function countRecords (args, store) {
  const collection = text(args.collection)
  if (collection !== 'patients' && collection !== 'users') {
    throw new ToolError('invalid-argument', 'count_records accepts patients or users.')
  }
  const filters = normalizeArgs(args)
  const value = collection === 'patients'
    ? await store.countPatients(filters)
    : await store.countUsers(filters)
  const place = filters.facilityCode
    ? facilityName(filters.facilityCode) || filters.facilityCode
    : text(filters.region) || 'Nay Pyi Taw'
  const period = text(filters.startDate) && text(filters.endDate)
    ? `from ${filters.startDate} to ${filters.endDate}`
    : 'all time'
  return {
    tool: 'count_records',
    collection,
    value,
    groups: [{ label: collection, count: value, percent: null }],
    chart: null,
    partial: false,
    summary: `${value} ${collection} in ${place}, ${period}.`
  }
}

const VISIT_READ_BATCH = 25
const SCAN_BUDGET_MS = 12000

async function groupedVisitRows (args, store, spec) {
  const started = Date.now()
  const filters = normalizeArgs(args)
  const hasGeo = !!(filters.facilityCode || text(filters.township) || text(filters.region))
  if (!hasGeo && text(filters.startDate) && text(filters.endDate)) {
    const page = await store.listVisitGroup({
      collection: args.collection,
      startDate: filters.startDate,
      endDate: filters.endDate,
      limit: VISIT_SCAN_CAP
    })
    return page
  }
  // The range describes visits, not the registration date of their parent patient.
  const patients = await store.listPatients({ ...filters, startDate: '', endDate: '', limit: PATIENT_SCAN_CAP })
  const rows = []
  let partial = patients.partial
  let seen = 0
  for (let index = 0; index < patients.rows.length;) {
    if (seen >= VISIT_SCAN_CAP || Date.now() - started >= SCAN_BUDGET_MS) {
      partial = true
      break
    }
    const remaining = VISIT_SCAN_CAP - seen
    const batch = patients.rows.slice(index, index + Math.min(VISIT_READ_BATCH, Math.ceil(remaining / VISITS_PER_PATIENT)))
    index += batch.length
    const limitFor = (i) => Math.min(VISITS_PER_PATIENT, remaining - i * VISITS_PER_PATIENT)
    const pages = await Promise.all(batch.map((patient, i) => (
      store.listVisits(patient.id, args.collection, limitFor(i))
    )))
    pages.forEach((visits, i) => {
      if (visits.length >= limitFor(i)) partial = true
      seen += visits.length
      visits.forEach((visit) => {
        if (!inDateRange(visit[spec.dateField], text(filters.startDate), text(filters.endDate))) return
        rows.push(visit)
      })
    })
  }
  return { rows, partial }
}

async function groupField (args, store) {
  assertScope(args)
  const collection = text(args.collection)
  const fieldName = text(args.field)
  const spec = fieldSpec(collection, fieldName)
  if (!spec) {
    throw new ToolError('invalid-argument', 'That field is not in the assistant catalog.')
  }
  const collectionInfo = collectionSpec(collection)
  const filters = normalizeArgs(args)
  let rows = []
  let partial = false
  if (collectionInfo.kind === 'patients') {
    const page = await store.listPatients({ ...filters, limit: PATIENT_SCAN_CAP })
    rows = page.rows
    partial = page.partial
  } else if (collectionInfo.kind === 'users') {
    const page = await store.listUsers({ ...filters, limit: PATIENT_SCAN_CAP })
    rows = page.rows
    partial = page.partial
  } else {
    const page = await groupedVisitRows({ ...args, ...filters }, store, collectionInfo)
    rows = page.rows
    partial = page.partial
  }
  const groups = tally(rows, fieldName, spec.values)
  const chartType = chartFor(args.chart, spec.values ? 'donut' : 'bar')
  return {
    tool: 'group_field',
    collection,
    field: fieldName,
    groups,
    value: groups.find((group) => group.label === 'Yes')?.count ?? null,
    chart: { type: chartType, title: spec.label },
    partial,
    summary: `${summaryFromGroups(spec.label, groups, partial)} Scope: ${
      filters.facilityCode
        ? facilityName(filters.facilityCode) || filters.facilityCode
        : text(filters.region) || 'Nay Pyi Taw'
    }, ${text(filters.startDate) && text(filters.endDate) ? `${filters.startDate} to ${filters.endDate}` : 'all time'}.`,
    facilityName: facilityName(filters.facilityCode)
  }
}

async function findPatients (args, store) {
  const filters = normalizeArgs(args)
  const patientId = text(filters.patientId)
  if (!patientId && !text(filters.name) && !scoped(filters)) {
    throw new ToolError('invalid-argument', 'Search patients by id, name plus a facility or township, or another scope.')
  }
  let page
  if (patientId) {
    const patient = await store.getPatient(patientId)
    page = { rows: patient ? [patient] : [], partial: false }
  } else {
    page = await store.listPatients({ ...filters, limit: PATIENT_SCAN_CAP })
  }
  const needle = text(filters.name).toLowerCase()
  const matched = page.rows.filter((row) => {
    if (!needle) return true
    return patientLabel(row).toLowerCase().includes(needle)
  })
  const rows = matched.slice(0, FIND_LIMIT).map((row) => publicCopy({ ...row, id: row.id }, PATIENT_PUBLIC_FIELDS))
  const partial = page.partial || matched.length > FIND_LIMIT
  let visits = []
  let openedPatientId = ''
  if (rows.length === 1 && args.includeVisits) {
    const collection = text(args.visitCollection || 'antenatal_visits')
    if (!collectionSpec(collection) || collectionSpec(collection).kind !== 'visits') {
      throw new ToolError('invalid-argument', 'Unknown visit collection.')
    }
    openedPatientId = rows[0].id
    const loaded = await store.listVisits(openedPatientId, collection, VISITS_PER_PATIENT)
    const allowed = ['id', collectionSpec(collection).dateField]
      .concat(Object.keys(collectionSpec(collection).fields))
    visits = loaded.map((visit) => publicCopy({ ...visit, id: visit.id }, allowed))
  }
  return {
    tool: 'find_patients',
    rows,
    visits,
    openedPatientId,
    value: rows.length,
    groups: [],
    chart: null,
    partial,
    summary: partial
      ? `Showing ${rows.length} matching patients. Ask for a tighter filter to see more.`
      : `Found ${rows.length} matching patients.`
  }
}

async function findUsers (args, store) {
  const filters = normalizeArgs(args)
  const hasFilter = ['role', 'status', 'township', 'region', 'facilityCode', 'approved']
    .some((key) => text(filters[key]) !== '')
  if (!hasFilter) {
    throw new ToolError('invalid-argument', 'Filter users by role, status, facility, township, or region.')
  }
  const page = await store.listUsers({ ...filters, limit: PATIENT_SCAN_CAP })
  const rows = page.rows.slice(0, FIND_LIMIT).map((row) => publicCopy({ ...row, id: row.id }, USER_PUBLIC_FIELDS))
  const partial = page.partial || page.rows.length > FIND_LIMIT
  const waitingMidwives = filters.role === 'Midwife' && filters.approved === 'false'
  const noun = waitingMidwives ? 'midwives waiting for approval' : 'accounts'
  return {
    tool: 'find_users',
    rows,
    value: rows.length,
    groups: [],
    chart: null,
    partial,
    summary: partial
      ? `Showing ${rows.length} ${noun}. Ask for a tighter filter to see more.`
      : `Found ${rows.length} ${noun}.`
  }
}

const metricNumber = (raw) => {
  if (typeof raw !== 'number' && (typeof raw !== 'string' || raw.trim() === '')) return null
  const number = Number(raw)
  return Number.isFinite(number) ? number : null
}

const categoryGroups = (raw) => Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {})
  .map(([label, value]) => ({ label, count: metricNumber(value), percent: null }))
  .filter((group) => group.count !== null)

const dashboardValue = (metric, metrics) => {
  const raw = valueAt(metrics, metric.numerator)
  if (metric.format === 'map') return categoryGroups(raw).reduce((sum, group) => sum + group.count, 0)
  const numerator = metricNumber(raw) ?? 0
  if (!metric.denominator) return numerator
  const denominator = metricNumber(valueAt(metrics, metric.denominator))
  if (denominator === null || denominator <= 0) return null
  const ratio = numerator / denominator
  if (metric.format === 'averageGrams') return Math.round(ratio)
  return Number((metric.format === 'percent' ? ratio * 100 : ratio).toFixed(1))
}

const dashboardUnit = (format) => {
  if (format === 'percent') return '%'
  if (format === 'average') return 'visits per client'
  if (format === 'averageGrams') return 'g'
  if (format === 'map') return 'category entries'
  return ''
}

async function queryDashboard (args, { user, runDashboardQuery }) {
  const key = text(args.metricKey)
  const split = key === 'registration_split'
  const definition = split ? metricByKey.total_clients : Object.hasOwn(metricByKey, key) && metricByKey[key]
  if (!definition) throw new ToolError('invalid-argument', 'Unknown dashboard metric.')
  const statistic = args.statistic || definition.format
  const useNumerator = statistic === 'count' && definition.format === 'percent'
  if (!useNumerator && statistic !== definition.format && !(statistic === 'percentage' && definition.format === 'percent')) {
    throw new ToolError('invalid-argument', 'Unsupported statistic for this indicator.')
  }
  const metric = useNumerator ? { ...definition, format: 'count', denominator: null } : definition
  const label = key === 'anc_tb' ? 'ANC clients flagged for TB symptoms or suspected TB' : metric.label
  const dimension = text(args.dimension || 'month')
  if (!CHART_DIMENSIONS.includes(dimension)) {
    throw new ToolError('invalid-argument', 'Chart dimension must be month, facility, township, or region.')
  }
  const byCategory = metric.format === 'map' && !text(args.dimension)
  const defaultChart = byCategory ? metric.chart : dimension === 'month' ? 'trend' : 'bar'
  const requestedChart = chartFor(args.chart, defaultChart)
  const chartType = (metric.denominator && requestedChart === 'donut') || (byCategory && requestedChart === 'trend')
    ? defaultChart
    : requestedChart
  const filters = normalizeArgs(args)
  if (!text(filters.startDate) || !text(filters.endDate)) {
    throw new ToolError('invalid-argument', 'Dashboard questions need a start date and an end date.')
  }
  const result = await runDashboardQuery(user, {
    periodMode: text(args.periodMode) || 'months',
    startDate: filters.startDate,
    endDate: filters.endDate,
    region: text(filters.region),
    township: text(filters.township),
    facilityCode: filters.facilityCode,
    department: text(args.department),
    facilityTypes: Array.isArray(args.facilityTypes) ? args.facilityTypes : []
  })
  const value = dashboardValue(metric, result.metrics)
  const series = byCategory
    ? categoryGroups(valueAt(result.metrics, metric.numerator))
    : (result.seriesByDimension?.[dimension] || []).map((item) => ({
        label: item.label, count: dashboardValue(metric, item.metrics), percent: null
      }))
  // The chart renderer coerces null to zero; only send measurable points.
  const groups = series.filter((point) => point.count !== null)
  const missing = series.length - groups.length
  const unit = dashboardUnit(metric.format)
  const display = value === null
    ? 'unavailable (no positive denominator)'
    : `${value}${unit && unit !== '%' ? ' ' : ''}${unit}`
  const scope = filters.facilityCode
    ? facilityName(filters.facilityCode) || filters.facilityCode
    : text(filters.township) || text(filters.region) || 'all regions'
  const period = text(args.periodMode) === 'all_time' ? 'all time' : `from ${filters.startDate} to ${filters.endDate}`
  if (split) {
    const [motherPath, babyPath] = metric.detailPaths
    const mothers = metricNumber(valueAt(result.metrics, motherPath)) ?? 0
    const babies = metricNumber(valueAt(result.metrics, babyPath)) ?? 0
    return {
      tool: 'query_dashboard', metricKey: key, partial: false, value: null,
      groups: [{ label: 'Mothers', count: mothers }, { label: 'Babies', count: babies }],
      chart: { type: 'donut', title: 'Mothers and babies', dimension: 'category' },
      summary: `Registration figures for ${scope}, ${period}: ${mothers} mothers and ${babies} babies.`,
      scope, period
    }
  }
  return {
    tool: 'query_dashboard',
    metricKey: metric.key,
    scope, period, statistic: metric.format,
    value,
    groups,
    chart: groups.length ? {
      type: chartType,
      title: unit ? `${label} (${unit})` : label,
      dimension: byCategory ? 'category' : dimension
    } : null,
    partial: false,
    summary: `${label} for ${scope}, ${period}: ${display}.` +
      (key === 'anc_tb' ? ' This is an ANC screening indicator, not a confirmed TB diagnosis.' : '') +
      (missing ? ` Unavailable groups omitted: ${missing} (no positive denominator).` : '')
  }
}

async function executeTool (name, args, deps) {
  assertReadTool(name)
  const input = args || {}
  if (name === 'count_records') return countRecords(input, deps.store)
  if (name === 'group_field') return groupField(input, deps.store)
  if (name === 'find_patients') return findPatients(input, deps.store)
  if (name === 'find_users') return findUsers(input, deps.store)
  if (name === 'query_dashboard') return queryDashboard(input, deps)
  throw new ToolError('permission-denied', 'That action is not available. The assistant can only read data.')
}

module.exports = {
  ToolError,
  FIND_LIMIT,
  executeTool,
  valueAt,
  publicCopy,
  tally,
  applyFacility
}
