'use strict'

const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { defineSecret } = require('firebase-functions/params')
const { FieldValue } = require('firebase-admin/firestore')
const admin = require('firebase-admin')
const { runDashboardV4Query } = require('../analytics/v4-functions')
const { catalogForPrompt } = require('./schema-catalog')
const { executeTool, ToolError } = require('./tools')
const { createFirestoreStore } = require('./firestore-store')
const { generateBazaarlink } = require('./bazaarlink')
const {
  answerText,
  describeModelError,
  fillToolArgs,
  planQuestion,
  todayInYangon
} = require('./plan')

const REGION = 'us-central1'
const MAX_ROUNDS = 4
const AUDIT_COLLECTION = 'assistant_audit'
const AUDIT_ARG_KEYS = [
  'collection',
  'field',
  'facilityCode',
  'township',
  'region',
  'startDate',
  'endDate',
  'metricKey',
  'role',
  'status',
  'patientId',
  'chart',
  'dimension'
]
const bazaarlinkApiKey = defineSecret('BAZAARLINK_API_KEY')

const FUNCTION_DECLARATIONS = [
  {
    name: 'query_dashboard',
    description: 'Read one registered dashboard metric and its chart series for a date range and optional geography.',
    parameters: {
      type: 'OBJECT',
      properties: {
        metricKey: { type: 'STRING', description: 'Metric key from dashboardMetrics.' },
        startDate: { type: 'STRING', description: 'YYYY-MM-DD' },
        endDate: { type: 'STRING', description: 'YYYY-MM-DD' },
        facilityCode: { type: 'STRING' },
        township: { type: 'STRING' },
        region: { type: 'STRING' },
        dimension: { type: 'STRING', description: 'month, facility, township, or region' },
        chart: { type: 'STRING', description: 'bar, donut, or trend' },
        periodMode: { type: 'STRING', description: 'months or all_time' }
      },
      required: ['metricKey', 'startDate', 'endDate']
    }
  },
  {
    name: 'count_records',
    description: 'Count patient or user records with equality filters. Use this for how many patients or users.',
    parameters: {
      type: 'OBJECT',
      properties: {
        collection: { type: 'STRING', description: 'patients or users' },
        facilityCode: { type: 'STRING' },
        township: { type: 'STRING' },
        region: { type: 'STRING' },
        role: { type: 'STRING' },
        status: { type: 'STRING' },
        approved: { type: 'STRING' },
        startDate: { type: 'STRING' },
        endDate: { type: 'STRING' }
      },
      required: ['collection']
    }
  },
  {
    name: 'group_field',
    description: 'Count one catalog field, including Goiter yes, no, and unknown. A facility, township, region, or date range is required. Percentages use answered values only.',
    parameters: {
      type: 'OBJECT',
      properties: {
        collection: { type: 'STRING' },
        field: { type: 'STRING' },
        facilityCode: { type: 'STRING' },
        township: { type: 'STRING' },
        region: { type: 'STRING' },
        startDate: { type: 'STRING' },
        endDate: { type: 'STRING' },
        chart: { type: 'STRING' }
      },
      required: ['collection', 'field']
    }
  },
  {
    name: 'find_patients',
    description: 'Find at most 20 patients by id, name, facility, or township, and optionally load one patient visits.',
    parameters: {
      type: 'OBJECT',
      properties: {
        patientId: { type: 'STRING' },
        name: { type: 'STRING' },
        facilityCode: { type: 'STRING' },
        township: { type: 'STRING' },
        region: { type: 'STRING' },
        includeVisits: { type: 'BOOLEAN' },
        visitCollection: { type: 'STRING' }
      }
    }
  },
  {
    name: 'find_users',
    description: 'List at most 20 user accounts by role, status, facility, township, or region. Never returns secrets.',
    parameters: {
      type: 'OBJECT',
      properties: {
        role: { type: 'STRING' },
        status: { type: 'STRING' },
        approved: { type: 'STRING' },
        facilityCode: { type: 'STRING' },
        township: { type: 'STRING' },
        region: { type: 'STRING' }
      }
    }
  }
]

const clip = (value, max) => String(value || '').trim().slice(0, max)

const sanitizeContext = (context) => {
  const source = context || {}
  return {
    startDate: clip(source.startDate, 10),
    endDate: clip(source.endDate, 10),
    region: clip(source.region, 80),
    township: clip(source.township, 80),
    facilityCode: clip(source.facilityCode, 20),
    facilityName: clip(source.facilityName, 160)
  }
}

const systemInstruction = () => {
  const catalog = catalogForPrompt()
  const today = todayInYangon()
  return [
    'You are the MNCH data assistant for a Super Admin.',
    'Choose one read-only tool. Never invent a count, percentage, name, or chart value.',
    'Use query_dashboard for dashboardMetrics. Always include startDate and endDate.',
    `Today is ${today}. The default scope is every facility in Nay Pyi Taw, all time.`,
    'Add a facility only when the question names one. Add dates only when the question names a period.',
    'For a dashboard question with no period, use periodMode all_time, startDate 2000-01-01, and endDate today, with region Nay Pyi Taw.',
    'Use group_field for form fields. Goiter is antenatal_visits.goiterStatus.',
    'A Goiter percentage is Yes divided by Yes + No + Unknown.',
    'Use count_records for how many patients or users exist.',
    'Midwives waiting for approval are users with role Midwife and approved false.',
    'Pass a facility name as written. The server resolves the code.',
    'Use English tool and field names even when the question is Burmese.',
    'If the field is not in the catalog, say it is not available.',
    'You cannot create, edit, or delete records.',
    `Catalog: ${JSON.stringify({
      collections: catalog.collections,
      dashboardMetrics: catalog.dashboardMetrics,
      tools: catalog.tools
    })}`
  ].join('\n')
}

const userTurn = (question, context) => [
  question,
  '',
  'Current dashboard filters:',
  JSON.stringify(context)
].join('\n')

const modelPayload = (result) => ({
  summary: result.summary,
  value: result.value,
  groups: result.groups || [],
  partial: !!result.partial,
  chart: result.chart || null,
  rows: (result.rows || []).slice(0, 20).map((row) => {
    const copy = { ...row }
    delete copy.password
    delete copy.token
    delete copy.apiKey
    return copy
  })
})

const auditFilters = (args) => {
  const filters = {}
  AUDIT_ARG_KEYS.forEach((key) => {
    if (args && args[key] !== undefined && args[key] !== '') filters[key] = args[key]
  })
  return filters
}

const present = (answer, last) => {
  const result = last && last.result || {}
  return {
    answer: answer || result.summary || 'I could not answer that from the available records.',
    tool: last ? last.name : '',
    value: result.value == null ? null : result.value,
    groups: result.groups || [],
    chart: result.chart || null,
    partial: !!result.partial,
    notice: result.partial
      ? 'This is not the full Nay Pyi Taw total. The read reached its limit before every record was included.'
      : '',
    rows: result.rows || []
  }
}

const answerQuestion = async ({
  user,
  question,
  context,
  store,
  runDashboardQuery,
  generate,
  audit
}) => {
  const asked = clip(question, 2000)
  if (!asked) throw new ToolError('invalid-argument', 'Enter a question.')
  const safeContext = sanitizeContext(context)
  const finish = async (name, args) => {
    const result = await executeTool(name, args, { store, user, runDashboardQuery })
    if (audit) {
      await audit({
        question: asked,
        tool: name,
        args,
        patientId: result.openedPatientId || ''
      })
    }
    return present(answerText(asked, result), { name, result })
  }
  const planned = planQuestion(asked, safeContext)
  if (planned) return finish(planned.name, planned.args)
  const contents = [{
    role: 'user',
    parts: [{ text: userTurn(asked, safeContext) }]
  }]
  let last = null
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const body = {
      systemInstruction: { parts: [{ text: systemInstruction() }] },
      tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
      contents
    }
    const payload = await generate(body)
    const parts = payload && payload.candidates && payload.candidates[0] &&
      payload.candidates[0].content && payload.candidates[0].content.parts || []
    const calls = parts.filter((part) => part.functionCall)
    const modelText = parts
      .filter((part) => part.text)
      .map((part) => part.text)
      .join('\n')
      .trim()
    if (!calls.length) return present(modelText, last)
    for (const part of calls) {
      const call = part.functionCall || {}
      const args = fillToolArgs(call.name, call.args || {}, safeContext, asked)
      const result = await executeTool(call.name, args, { store, user, runDashboardQuery })
      last = { name: call.name, result }
      if (audit) {
        await audit({
          question: asked,
          tool: call.name,
          args,
          patientId: result.openedPatientId || ''
        })
      }
    }
    return present(answerText(asked, last.result), last)
  }
  return present('I need a narrower question to finish this safely.', last)
}

const loadAssistantUser = async (request, database) => {
  if (!request || !request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in is required.')
  }
  const snapshot = await database.collection('users').doc(request.auth.uid).get()
  if (!snapshot.exists) throw new HttpsError('permission-denied', 'User profile not found.')
  const profile = snapshot.data() || {}
  const role = String(profile.role || '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (role !== 'super admin') {
    throw new HttpsError('permission-denied', 'Only Super Admin can use the data assistant.')
  }
  return { ...profile, uid: request.auth.uid, role }
}

const askWithDatabase = async (request, dependencies) => {
  try {
    const database = dependencies.database
    const user = await loadAssistantUser(request, database)
    return await answerQuestion({
      user,
      question: request.data && request.data.question,
      context: request.data && request.data.context,
      store: dependencies.store || createFirestoreStore(database),
      runDashboardQuery: dependencies.runDashboardQuery || runDashboardV4Query,
      generate: dependencies.generate,
      audit: dependencies.audit || (async ({ question, tool, args, patientId }) => {
        try {
          await database.collection(AUDIT_COLLECTION).add({
            uid: user.uid,
            question: String(question || '').slice(0, 500),
            tool,
            filters: auditFilters(args),
            patientId: patientId || '',
            createdAt: FieldValue.serverTimestamp()
          })
        } catch (error) {
          console.error('assistant audit failed', error)
        }
      })
    })
  } catch (error) {
    if (error instanceof HttpsError) throw error
    if (error instanceof ToolError) throw new HttpsError(error.code, error.message)
    const explained = describeModelError(error)
    if (explained) throw new HttpsError('unavailable', explained)
    console.error('askDashboardAssistant failed', error)
    throw new HttpsError('internal', 'The assistant could not answer that question.')
  }
}

const askDashboardAssistant = onCall({
  region: REGION,
  timeoutSeconds: 120,
  memory: '512MiB',
  secrets: [bazaarlinkApiKey]
}, async (request) => askWithDatabase(request, {
  database: admin.firestore(),
  generate: (body) => generateBazaarlink({ apiKey: bazaarlinkApiKey.value(), body })
}))

module.exports = {
  AUDIT_COLLECTION,
  FUNCTION_DECLARATIONS,
  modelPayload,
  present,
  answerQuestion,
  loadAssistantUser,
  askWithDatabase,
  askDashboardAssistant,
  systemInstruction
}
