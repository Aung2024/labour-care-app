'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { HttpsError } = require('firebase-functions/v2/https')
const { executeTool, publicCopy, ToolError } = require('../src/assistant/tools')
const { FACILITIES } = require('../src/assistant/facilities')
const { isDeniedField } = require('../src/assistant/schema-catalog')
const { FUNCTION_DECLARATIONS, answerQuestion, loadAssistantUser, modelPayload } = require('../src/assistant/ask')
const { allTimeRange, describeModelError, thisYearRange } = require('../src/assistant/plan')
const { fromCompletion, openAiTools, toMessages } = require('../src/assistant/bazaarlink')
const { runDashboardV4Query } = require('../src/analytics/v4-functions')

const createMemoryStore = (data) => {
  const patients = data.patients || []
  const users = data.users || []
  const visits = data.visits || {}
  const matchesPatient = (row, filters) => {
    if (row.deleted || row.isDeleted) return false
    if (filters.facilityCode && row.facility_code !== filters.facilityCode) return false
    if (filters.township && row.township !== filters.township) return false
    if (filters.region && row.region !== filters.region) return false
    if (filters.startDate && String(row.registration_date || '') < filters.startDate) return false
    if (filters.endDate && String(row.registration_date || '') > filters.endDate) return false
    return true
  }
  const matchesUser = (row, filters) => {
    if (filters.role && row.role !== filters.role) return false
    if (filters.status && row.status !== filters.status) return false
    if (filters.township && row.township !== filters.township) return false
    if (filters.region && row.region !== filters.region) return false
    if (filters.facilityCode && row.facility_code !== filters.facilityCode) return false
    if (filters.approved === 'true' && row.approved !== true) return false
    if (filters.approved === 'false' && row.approved !== false) return false
    return true
  }
  return {
    async countPatients (filters) {
      return patients.filter((row) => matchesPatient(row, filters)).length
    },
    async countUsers (filters) {
      return users.filter((row) => matchesUser(row, filters)).length
    },
    async listPatients (filters) {
      const rows = patients.filter((row) => matchesPatient(row, filters))
      const limit = Number(filters.limit) || rows.length
      return { rows: rows.slice(0, limit), partial: rows.length > limit }
    },
    async getPatient (patientId) {
      return patients.find((row) => row.id === patientId || row.patient_id === patientId) || null
    },
    async listUsers (filters) {
      const rows = users.filter((row) => matchesUser(row, filters))
      const limit = Number(filters.limit) || rows.length
      return { rows: rows.slice(0, limit), partial: rows.length > limit }
    },
    async listVisits (patientId, collection, limit) {
      const rows = (visits[patientId] && visits[patientId][collection]) || []
      return rows.slice(0, Number(limit) || rows.length)
    },
    async listVisitGroup () {
      return { rows: [], partial: false }
    }
  }
}

const userDatabase = (users) => ({
  collection () {
    return {
      doc (id) {
        return {
          async get () {
            const data = users[id]
            return { exists: !!data, data: () => data }
          }
        }
      }
    }
  }
})

test('facility names in the assistant match the registration catalog', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../js/facility-config.js'), 'utf8')
  const context = { window: {}, localStorage: { getItem: () => 'en' } }
  vm.runInNewContext(source, context)
  const browserFacilities = context.window.FacilityConfig.getFacilities()
  assert.equal(browserFacilities.length, FACILITIES.length)
  browserFacilities.forEach((facility) => {
    const match = FACILITIES.find((item) => item.code === facility.code)
    assert.ok(match)
    assert.equal(match.name_en, facility.name_en)
  })
})

test('denied fields stay out of assistant records', () => {
  assert.equal(isDeniedField('password'), true)
  assert.equal(isDeniedField('apiKey'), true)
  const copy = publicCopy({
    email: 'midwife@example.com',
    password: 'secret',
    token: 'token',
    apiKey: 'key'
  }, ['email', 'password', 'token', 'apiKey'])
  assert.equal(copy.email, 'midwife@example.com')
  assert.equal(copy.password, undefined)
  assert.equal(copy.token, undefined)
  assert.equal(copy.apiKey, undefined)
})

test('only a Super Admin can open the assistant', async () => {
  await assert.rejects(
    () => loadAssistantUser({ auth: { uid: 'midwife-1' } }, userDatabase({
      'midwife-1': { role: 'Midwife' }
    })),
    (error) => error instanceof HttpsError && error.code === 'permission-denied'
  )
  const admin = await loadAssistantUser({ auth: { uid: 'admin-1' } }, userDatabase({
    'admin-1': { role: 'Super Admin', region: 'Nay Pyi Taw' }
  }))
  assert.equal(admin.role, 'super admin')
  assert.equal(admin.uid, 'admin-1')
})

test('Goiter groups count Yes, No, Unknown, and blank for one facility', async () => {
  const store = createMemoryStore({
    patients: [
      { id: 'p1', name: 'Daw Aye', facility_code: '007' },
      { id: 'p2', name: 'Daw Hla', facility_code: '007' },
      { id: 'p3', name: 'Daw Mya', facility_code: '008' }
    ],
    visits: {
      p1: {
        antenatal_visits: [
          { id: 'v1', goiterStatus: 'Yes', visitDate: '2026-01-01' },
          { id: 'v2', goiterStatus: 'No', visitDate: '2026-02-01' }
        ]
      },
      p2: {
        antenatal_visits: [
          { id: 'v3', goiterStatus: 'Unknown', visitDate: '2026-02-01' },
          { id: 'v4', goiterStatus: '', visitDate: '2026-03-01' }
        ]
      },
      p3: {
        antenatal_visits: [
          { id: 'v5', goiterStatus: 'Yes', visitDate: '2026-02-01' }
        ]
      }
    }
  })
  const result = await executeTool('group_field', {
    collection: 'antenatal_visits',
    field: 'goiterStatus',
    facilityCode: 'Pyinmana General Hospital (200 Bedded)'
  }, { store })
  const count = (label) => result.groups.find((group) => group.label === label).count
  assert.equal(count('Yes'), 1)
  assert.equal(count('No'), 1)
  assert.equal(count('Unknown'), 1)
  assert.equal(count('(blank)'), 1)
  assert.equal(result.groups.find((group) => group.label === 'Yes').percent, 33.3)
  assert.equal(result.chart.type, 'donut')
  assert.equal(JSON.stringify(result).includes('Daw Aye'), false)
})

test('patient lookup stops at 20 matches', async () => {
  const patients = Array.from({ length: 25 }, (_, index) => ({
    id: 'patient-' + index,
    name: 'Patient ' + index,
    township: 'Pyinmana'
  }))
  const result = await executeTool('find_patients', { township: 'Pyinmana' }, {
    store: createMemoryStore({ patients })
  })
  assert.equal(result.rows.length, 20)
  assert.equal(result.partial, true)
})

test('user lookup removes secrets', async () => {
  const result = await executeTool('find_users', {
    role: 'Midwife',
    status: 'pending'
  }, {
    store: createMemoryStore({
      users: [{
        id: 'user-1',
        role: 'Midwife',
        status: 'pending',
        email: 'midwife@example.com',
        password: 'secret',
        token: 'token',
        apiKey: 'key'
      }]
    })
  })
  assert.equal(result.rows.length, 1)
  assert.equal(result.rows[0].email, 'midwife@example.com')
  assert.equal(result.rows[0].password, undefined)
  assert.equal(result.rows[0].token, undefined)
  assert.equal(result.rows[0].apiKey, undefined)
  assert.equal(JSON.stringify(modelPayload(result)).includes('secret'), false)
})

test('write tools are rejected', async () => {
  await assert.rejects(
    () => executeTool('delete_patient', { patientId: 'p1' }, { store: createMemoryStore({}) }),
    (error) => error instanceof ToolError && error.code === 'permission-denied'
  )
})

test('unknown chart dimensions are rejected', async () => {
  await assert.rejects(
    () => executeTool('query_dashboard', {
      metricKey: 'anc_clients',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      dimension: 'village'
    }, {
      user: { role: 'super admin' },
      runDashboardQuery: async () => {
        throw new Error('The dashboard query should not run.')
      }
    }),
    (error) => error instanceof ToolError && error.code === 'invalid-argument'
  )
  assert.equal(typeof runDashboardV4Query, 'function')
})

test('Bazaarlink keeps the tool call id and the tool result together', () => {
  const tools = openAiTools(FUNCTION_DECLARATIONS)
  assert.equal(tools[0].function.parameters.type, 'object')
  const messages = toMessages({
    systemInstruction: { parts: [{ text: 'Use tools.' }] },
    contents: [
      { role: 'user', parts: [{ text: 'How many patients?' }] },
      { role: 'model', parts: [{ functionCall: { name: 'count_records', args: { collection: 'patients' } } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'count_records', response: { value: 12 } } }] }
    ]
  })
  assert.equal(messages[2].tool_calls[0].id, messages[3].tool_call_id)
  assert.match(messages[3].content, /"value":12/)
  const parsed = fromCompletion({
    choices: [{
      message: {
        content: '',
        tool_calls: [{
          id: 'call_abc',
          function: { name: 'count_records', arguments: '{"collection":"patients"}' }
        }]
      }
    }]
  })
  assert.equal(parsed.candidates[0].content.parts[0].functionCall.args.collection, 'patients')
})

test('common questions answer from the records without the model', async () => {
  const year = thisYearRange()
  let dashboardInput = null
  const clients = await answerQuestion({
    user: { uid: 'admin-1', role: 'super admin' },
    question: 'How many clients this year?',
    context: {},
    store: createMemoryStore({ patients: [] }),
    runDashboardQuery: async (user, input) => {
      dashboardInput = input
      return {
        metrics: { registration: { total: 40 } },
        seriesByDimension: { month: [{ label: '2026-01', metrics: { registration: { total: 40 } } }] }
      }
    },
    generate: async () => {
      throw new Error('The model should not be called.')
    }
  })
  assert.equal(dashboardInput.startDate, year.startDate)
  assert.equal(dashboardInput.endDate, year.endDate)
  assert.match(clients.answer, /Total Clients for Nay Pyi Taw, from/)
  assert.equal(clients.value, 40)

  const patients = await answerQuestion({
    user: { uid: 'admin-1', role: 'super admin' },
    question: 'လူနာဘယ်နှစ်ယောက်ရှိသလဲ',
    context: {},
    store: createMemoryStore({
      patients: [
        { id: 'p1', facility_code: '007', region: 'Nay Pyi Taw' },
        { id: 'p2', facility_code: '008', region: 'Nay Pyi Taw' },
        { id: 'p3', facility_code: '099', region: 'Yangon' }
      ]
    }),
    runDashboardQuery: async () => {
      throw new Error('The dashboard query should not run.')
    },
    generate: async () => {
      throw new Error('The model should not be called.')
    }
  })
  assert.equal(patients.answer, 'လူနာ 2 ယောက် ရှိသည်။')
  assert.equal(patients.value, 2)

  const goiter = await answerQuestion({
    user: { uid: 'admin-1', role: 'super admin' },
    question: 'Goiter yes and no percentages for Pyinmana General Hospital',
    context: {},
    store: createMemoryStore({
      patients: [{ id: 'p1', name: 'Daw Aye', facility_code: '007' }],
      visits: {
        p1: {
          antenatal_visits: [
            { id: 'v1', goiterStatus: 'Yes' },
            { id: 'v2', goiterStatus: 'No' }
          ]
        }
      }
    }),
    runDashboardQuery: async () => {
      throw new Error('The dashboard query should not run.')
    },
    generate: async () => {
      throw new Error('The model should not be called.')
    }
  })
  assert.equal(goiter.chart.type, 'donut')
  assert.match(goiter.answer, /Yes: 1/)
  assert.equal(goiter.answer.includes('Daw Aye'), false)

  const midwives = await answerQuestion({
    user: { uid: 'admin-1', role: 'super admin' },
    question: 'Which midwives are waiting for approval?',
    context: {},
    store: createMemoryStore({
      users: [
        { id: 'm1', role: 'Midwife', approved: false, name: 'Daw Hla', password: 'secret', region: 'Nay Pyi Taw' },
        { id: 'm2', role: 'Midwife', approved: true, name: 'Daw Myint', region: 'Nay Pyi Taw' }
      ]
    }),
    runDashboardQuery: async () => {
      throw new Error('The dashboard query should not run.')
    },
    generate: async () => {
      throw new Error('The model should not be called.')
    }
  })
  assert.equal(midwives.value, 1)
  assert.equal(midwives.rows[0].name, 'Daw Hla')
  assert.equal(midwives.rows[0].password, undefined)
})

test('an ANC question uses all of Nay Pyi Taw and does not call the model', async () => {
  const allTime = allTimeRange()
  const result = await answerQuestion({
    user: { uid: 'admin-1', role: 'super admin' },
    question: 'ANC ဘယ်လိုရှိသလဲ',
    context: { facilityCode: '007', startDate: '2026-01-01', endDate: '2026-01-31' },
    store: createMemoryStore({}),
    runDashboardQuery: async (user, input) => {
      assert.equal(input.region, 'Nay Pyi Taw')
      assert.equal(input.facilityCode, '')
      assert.equal(input.periodMode, 'all_time')
      assert.equal(input.startDate, allTime.startDate)
      assert.equal(input.endDate, allTime.endDate)
      return { metrics: { anc: { clients: 15 } }, seriesByDimension: { month: [] } }
    },
    generate: async () => {
      throw new Error('The model should not be called.')
    }
  })
  assert.match(result.answer, /ANC Clients for Nay Pyi Taw, all time/)
  assert.equal(result.value, 15)
})

test('a dashboard question with no period uses all of Nay Pyi Taw', async () => {
  const allTime = allTimeRange()
  const result = await answerQuestion({
    user: { uid: 'admin-1', role: 'super admin' },
    question: 'Show the registered client total',
    context: { facilityCode: '007', startDate: '2026-01-01', endDate: '2026-01-31' },
    store: createMemoryStore({}),
    runDashboardQuery: async (user, input) => {
      assert.equal(input.region, 'Nay Pyi Taw')
      assert.equal(input.facilityCode, '')
      assert.equal(input.periodMode, 'all_time')
      assert.equal(input.startDate, allTime.startDate)
      return { metrics: { registration: { total: 7 } }, seriesByDimension: { month: [] } }
    },
    generate: async () => ({
      candidates: [{
        content: {
          parts: [{
            functionCall: {
              name: 'query_dashboard',
              args: { metricKey: 'total_clients', dimension: 'month', chart: 'trend' }
            }
          }]
        }
      }]
    })
  })
  assert.match(result.answer, /Total Clients for Nay Pyi Taw, all time/)
  assert.equal(result.value, 7)
})

test('the free model limit is explained in plain language', () => {
  const message = describeModelError(new Error(
    'You have reached the daily limit of 60 free-model requests for your account'
  ))
  assert.match(message, /6:30 AM/)
})

test('a model tool call returns the verified summary and not a patient export', async () => {
  const bodies = []
  const result = await answerQuestion({
    user: { uid: 'admin-1', role: 'super admin' },
    question: 'Show the thyroid enlargement field for this facility',
    context: { facilityCode: '007', facilityName: 'Pyinmana General Hospital (200 Bedded)' },
    store: createMemoryStore({
      patients: [{ id: 'p1', name: 'Daw Aye', facility_code: '007' }],
      visits: {
        p1: {
          antenatal_visits: [
            { id: 'v1', goiterStatus: 'Yes' },
            { id: 'v2', goiterStatus: 'No' },
            { id: 'v3', goiterStatus: 'Unknown' },
            { id: 'v4', goiterStatus: '' }
          ]
        }
      }
    }),
    runDashboardQuery: async () => {
      throw new Error('The dashboard query should not run.')
    },
    audit: async () => {},
    generate: async (body) => {
      bodies.push(body)
      if (bodies.length === 1) {
        return {
          candidates: [{
            content: {
              parts: [{
                functionCall: {
                  name: 'group_field',
                  args: {
                    collection: 'antenatal_visits',
                    field: 'goiterStatus',
                    facilityCode: '007'
                  }
                }
              }]
            }
          }]
        }
      }
      return {
        candidates: [{
          content: { parts: [{ text: 'Yes, No, and Unknown are each 33.3%.' }] }
        }]
      }
    }
  })
  assert.equal(bodies.length, 1)
  assert.match(result.answer, /Yes: 1 \(33\.3%\)/)
  assert.equal(result.answer.includes('Daw Aye'), false)
  assert.equal(result.value, 1)
  assert.equal(result.chart.type, 'donut')
})
