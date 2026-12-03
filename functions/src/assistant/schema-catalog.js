'use strict'

const { DASHBOARD_METRICS } = require('../analytics/v4-registry')
const { FACILITIES } = require('./facilities')

const DENIED_FIELDS = Object.freeze([
  'password',
  'newPassword',
  'passwordHash',
  'token',
  'idToken',
  'refreshToken',
  'apiKey',
  'secret',
  'credential',
  'credentials',
  'serviceAccount',
  'privateKey'
])

const PATIENT_PUBLIC_FIELDS = Object.freeze([
  'id',
  'name',
  'patient_name',
  'patientName',
  'patient_id',
  'patientId',
  'patient_type',
  'status',
  'facility_code',
  'township',
  'region',
  'registration_date',
  'phone'
])

const USER_PUBLIC_FIELDS = Object.freeze([
  'id',
  'name',
  'displayName',
  'midwife_name',
  'email',
  'role',
  'township',
  'region',
  'facility_code',
  'status',
  'approved',
  'phone'
])

const field = (label, options = {}) => Object.freeze({
  label,
  values: options.values ? Object.freeze(options.values.slice()) : null,
  dateField: options.dateField || ''
})

const COLLECTIONS = Object.freeze({
  patients: Object.freeze({
    kind: 'patients',
    dateField: 'registration_date',
    fields: Object.freeze({
      patient_type: field('Patient type', { values: ['mother', 'baby'] }),
      status: field('Patient status'),
      township: field('Township'),
      region: field('Region'),
      facility_code: field('Facility code')
    })
  }),
  users: Object.freeze({
    kind: 'users',
    dateField: '',
    fields: Object.freeze({
      role: field('Account role'),
      status: field('Account status'),
      approved: field('Approved', { values: ['true', 'false'] }),
      township: field('Township'),
      region: field('Region'),
      facility_code: field('Facility code')
    })
  }),
  antenatal_visits: Object.freeze({
    kind: 'visits',
    dateField: 'visitDate',
    fields: Object.freeze({
      goiterStatus: field('Goiter', { values: ['Yes', 'No', 'Unknown'] }),
      tbSymptoms: field('Tuberculosis', { values: ['Yes', 'No'] }),
      high_risk: field('High risk', { values: ['yes', 'no'] }),
      gbvSuspected: field('GBV suspected', { values: ['yes', 'no'] }),
      deworming: field('Deworming'),
      vitaminB1: field('Vitamin B1')
    })
  }),
  postpartum_visits: Object.freeze({
    kind: 'visits',
    dateField: 'visitDate',
    fields: Object.freeze({
      ironFolic: field('Iron and folate')
    })
  }),
  newborn_care: Object.freeze({
    kind: 'visits',
    dateField: 'visitDate',
    fields: Object.freeze({
      breastfeeding: field('Breastfeeding')
    })
  })
})

const CHART_TYPES = Object.freeze(['bar', 'donut', 'trend'])
const CHART_DIMENSIONS = Object.freeze(['month', 'facility', 'township', 'region'])
const READ_TOOLS = Object.freeze([
  'query_dashboard',
  'count_records',
  'group_field',
  'find_patients',
  'find_users'
])

const isDeniedField = (name) => {
  const key = String(name || '').replace(/[_-]/g, '').toLowerCase()
  return DENIED_FIELDS.some((denied) => key.includes(denied.replace(/[_-]/g, '').toLowerCase()))
}

const collectionSpec = (name) => COLLECTIONS[String(name || '')] || null

const fieldSpec = (collectionName, fieldName) => {
  const collection = collectionSpec(collectionName)
  if (!collection || isDeniedField(fieldName)) return null
  return collection.fields[fieldName] || null
}

const catalogForPrompt = () => ({
  facilities: FACILITIES.map((facility) => ({
    code: facility.code,
    name: facility.name_en,
    township: facility.township || '',
    region: facility.region || ''
  })),
  collections: Object.entries(COLLECTIONS).map(([name, collection]) => ({
    name,
    dateField: collection.dateField,
    fields: Object.entries(collection.fields).map(([key, item]) => ({
      field: key,
      label: item.label,
      values: item.values
    }))
  })),
  dashboardMetrics: DASHBOARD_METRICS.map((metric) => ({
    key: metric.key,
    label: metric.label,
    path: metric.numerator,
    format: metric.format
  })),
  deniedFields: DENIED_FIELDS,
  tools: READ_TOOLS
})

module.exports = {
  DENIED_FIELDS,
  PATIENT_PUBLIC_FIELDS,
  USER_PUBLIC_FIELDS,
  COLLECTIONS,
  CHART_TYPES,
  CHART_DIMENSIONS,
  READ_TOOLS,
  isDeniedField,
  collectionSpec,
  fieldSpec,
  catalogForPrompt
}
