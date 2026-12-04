'use strict'

const { FACILITIES } = require('./facilities')

const normalize = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ')

const todayInYangon = (now = new Date()) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Yangon',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
}).format(now)

const thisYearRange = (now = new Date()) => {
  const today = todayInYangon(now)
  return { startDate: `${today.slice(0, 4)}-01-01`, endDate: today }
}

const mentionsThisYear = (question) => /this year|ယခုနှစ်|ဒီနှစ်/i.test(question)

const facilityMentioned = (question) => {
  const asked = normalize(question)
  const hits = FACILITIES.filter((facility) => {
    const name = normalize(facility.name_en)
    const stem = normalize(String(facility.name_en).split('(')[0])
    return (name.length > 3 && asked.includes(name)) || (stem.length >= 8 && asked.includes(stem))
  })
  return hits.length === 1 ? hits[0].name_en : ''
}

const placeArgs = (question, context) => {
  const args = {}
  if (context.facilityCode) args.facilityCode = context.facilityCode
  else if (context.facilityName) args.facilityName = context.facilityName
  else {
    const name = facilityMentioned(question)
    if (name) args.facilityName = name
  }
  if (context.township) args.township = context.township
  if (context.region) args.region = context.region
  return args
}

const dateArgs = (question, context, now) => {
  if (context.startDate && context.endDate) {
    return { startDate: context.startDate, endDate: context.endDate }
  }
  if (mentionsThisYear(question)) return thisYearRange(now)
  return {}
}

const planQuestion = (question, context = {}, now = new Date()) => {
  const asked = String(question || '')
  const place = placeArgs(asked, context)
  const dates = dateArgs(asked, context, now)

  if (/goiter|လည်ပင်း|ဂွိုက်တာ|ဂွိုင်တာ/i.test(asked)) {
    const args = {
      collection: 'antenatal_visits',
      field: 'goiterStatus',
      chart: 'donut',
      ...place
    }
    if (!args.facilityCode && !args.facilityName && !args.township && !args.region) {
      Object.assign(args, dates.startDate ? dates : thisYearRange(now))
    }
    return { name: 'group_field', args }
  }

  if (/waiting for approval|midwives are waiting|approval စောင့်/i.test(asked)) {
    return { name: 'find_users', args: { role: 'Midwife', approved: 'false', ...place } }
  }

  if (/how many clients this year|clients this year|ယခုနှစ်.*လူနာ|ဒီနှစ်.*လူနာ/i.test(asked)) {
    return {
      name: 'query_dashboard',
      args: {
        metricKey: 'total_clients',
        dimension: 'month',
        chart: 'trend',
        periodMode: 'months',
        ...place,
        ...(dates.startDate ? dates : thisYearRange(now))
      }
    }
  }

  if (/how many (patients|clients)|လူနာဘယ်နှစ်|လူနာ.*ရှိ/i.test(asked)) {
    return {
      name: 'count_records',
      args: { collection: 'patients', ...place, ...dates }
    }
  }

  return null
}

const fillToolArgs = (name, args, context = {}, question = '', now = new Date()) => {
  const next = { ...(args || {}) }
  const place = placeArgs(question, context)
  if (!next.facilityCode && !next.facilityName && !next.township && !next.region) {
    if (place.facilityCode) next.facilityCode = place.facilityCode
    if (place.facilityName) next.facilityName = place.facilityName
    if (place.township) next.township = place.township
    if (place.region) next.region = place.region
  }
  const needsDates = name === 'query_dashboard' || mentionsThisYear(question)
  if (needsDates && (!next.startDate || !next.endDate)) {
    const dates = dateArgs(question, context, now)
    const range = dates.startDate ? dates : thisYearRange(now)
    next.startDate = next.startDate || range.startDate
    next.endDate = next.endDate || range.endDate
  }
  return next
}

const answerText = (question, result) => {
  const summary = result && result.summary || ''
  if (!/[\u1000-\u109F]/.test(question)) return summary
  if (result.tool === 'count_records' && result.collection === 'patients') {
    return `လူနာ ${result.value} ယောက် ရှိသည်။`
  }
  if (result.field === 'goiterStatus') {
    const parts = (result.groups || [])
      .filter((group) => group.label !== '(blank)')
      .map((group) => `${group.label} ${group.count} (${group.percent}%)`)
    return `လည်ပင်းကြီး အဖြေပေးထားသော မှတ်တမ်းများထဲတွင် ${parts.join('၊ ')} ဖြစ်သည်။`
  }
  return summary
}

const describeModelError = (error) => {
  const message = String(error && error.message || '')
  if (/daily limit of 60/i.test(message)) {
    return 'The free assistant allowance for today is used up. It resets at 6:30 AM Myanmar time. A client count, a Goiter question, or midwives waiting for approval can still be answered.'
  }
  if (/currently full/i.test(message)) {
    return 'The free assistant is busy right now. Wait about 30 seconds and ask again.'
  }
  return ''
}

module.exports = {
  todayInYangon,
  thisYearRange,
  facilityMentioned,
  planQuestion,
  fillToolArgs,
  answerText,
  describeModelError
}
