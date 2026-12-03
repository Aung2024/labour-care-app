'use strict'

const text = (value) => String(value || '').trim()

const isDeleted = (row) => !!(row && (row.deleted === true || row.isDeleted === true))

const mapDoc = (doc) => ({ id: doc.id, ...(doc.data() || {}) })

const applyPatientQuery = (query, filters) => {
  if (text(filters.facilityCode)) return query.where('facility_code', '==', filters.facilityCode)
  if (text(filters.township)) return query.where('township', '==', filters.township)
  if (text(filters.region)) return query.where('region', '==', filters.region)
  return query
}

const applyDateQuery = (query, filters, fieldName) => {
  if (!fieldName) return query
  if (text(filters.startDate)) query = query.where(fieldName, '>=', filters.startDate)
  if (text(filters.endDate)) query = query.where(fieldName, '<=', filters.endDate)
  return query
}

const createFirestoreStore = (db) => ({
  async countPatients (filters) {
    let query = applyDateQuery(
      applyPatientQuery(db.collection('patients'), filters),
      filters,
      'registration_date'
    )
    if (text(filters.status)) query = query.where('status', '==', filters.status)
    const snapshot = await query.count().get()
    return snapshot.data().count
  },

  async countUsers (filters) {
    let query = db.collection('users')
    if (text(filters.role)) query = query.where('role', '==', filters.role)
    if (text(filters.status)) query = query.where('status', '==', filters.status)
    if (text(filters.township)) query = query.where('township', '==', filters.township)
    if (text(filters.region)) query = query.where('region', '==', filters.region)
    if (text(filters.facilityCode)) query = query.where('facility_code', '==', filters.facilityCode)
    if (text(filters.approved) !== '') query = query.where('approved', '==', filters.approved !== 'false')
    const snapshot = await query.count().get()
    return snapshot.data().count
  },

  async listPatients (filters) {
    const limit = Number(filters.limit) || 20
    let query = applyDateQuery(
      applyPatientQuery(db.collection('patients'), filters),
      filters,
      text(filters.startDate) || text(filters.endDate) ? 'registration_date' : ''
    )
    const snapshot = await query.limit(limit).get()
    return {
      rows: snapshot.docs.map(mapDoc).filter((row) => !isDeleted(row)),
      partial: snapshot.size >= limit
    }
  },

  async getPatient (patientId) {
    const direct = await db.collection('patients').doc(patientId).get()
    if (direct.exists) {
      const row = mapDoc(direct)
      return isDeleted(row) ? null : row
    }
    for (const fieldName of ['patient_id', 'patientId']) {
      const snapshot = await db.collection('patients').where(fieldName, '==', patientId).limit(1).get()
      if (!snapshot.empty) {
        const row = mapDoc(snapshot.docs[0])
        if (!isDeleted(row)) return row
      }
    }
    return null
  },

  async listUsers (filters) {
    const limit = Number(filters.limit) || 20
    let query = db.collection('users')
    if (text(filters.role)) query = query.where('role', '==', filters.role)
    if (text(filters.status)) query = query.where('status', '==', filters.status)
    if (text(filters.township)) query = query.where('township', '==', filters.township)
    if (text(filters.region)) query = query.where('region', '==', filters.region)
    if (text(filters.facilityCode)) query = query.where('facility_code', '==', filters.facilityCode)
    if (text(filters.approved) !== '') query = query.where('approved', '==', filters.approved !== 'false')
    const snapshot = await query.limit(limit).get()
    return {
      rows: snapshot.docs.map(mapDoc),
      partial: snapshot.size >= limit
    }
  },

  async listVisits (patientId, collection, limit) {
    const snapshot = await db.collection('patients').doc(patientId).collection(collection)
      .limit(Number(limit) || 40)
      .get()
    return snapshot.docs.map(mapDoc)
  },

  async listVisitGroup ({ collection, startDate, endDate, limit }) {
    let query = db.collectionGroup(collection)
    if (text(startDate)) query = query.where('visitDate', '>=', startDate)
    if (text(endDate)) query = query.where('visitDate', '<=', endDate)
    const snapshot = await query.limit(Number(limit) || 2000).get()
    return {
      rows: snapshot.docs.map(mapDoc),
      partial: snapshot.size >= (Number(limit) || 2000)
    }
  }
})

module.exports = {
  createFirestoreStore
}
