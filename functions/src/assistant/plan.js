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
  return { startDate: `${today.slice(0, 4)}-01-01`, endDate: today, periodMode: 'months' }
}

const allTimeRange = (now = new Date()) => ({
  startDate: ALL_TIME_START,
  endDate: todayInYangon(now),
  periodMode: 'all_time'
})

const DEFAULT_REGION = 'Nay Pyi Taw'
const ALL_TIME_START = '2000-01-01'

const mentionsThisYear = (question) => /this year|ယခုနှစ်|ဒီနှစ်/i.test(question)

const asksForThisFacility = (question) => /this facility|this hospital|ဒီဆေးရုံ|ဒီဌာန/i.test(question)

const asksForThisPeriod = (question) => /this period|this range|ဒီကာလ/i.test(question)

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
  const named = facilityMentioned(question)
  if (named) return { facilityName: named }
  if (asksForThisFacility(question)) {
    if (context.facilityCode) return { facilityCode: context.facilityCode }
    if (context.facilityName) return { facilityName: context.facilityName }
  }
  if (context.township && /this township|ဒီမြို့နယ်/i.test(question)) {
    return { township: context.township }
  }
  return { region: DEFAULT_REGION }
}

const dateArgs = (question, context, now) => {
  if (asksForThisPeriod(question) && context.startDate && context.endDate) {
    return { startDate: context.startDate, endDate: context.endDate, periodMode: 'months' }
  }
  if (mentionsThisYear(question)) return thisYearRange(now)
  return {}
}

const planQuestion = (question, context = {}, now = new Date()) => {
  const asked = String(question || '')
  const place = placeArgs(asked, context)
  const dates = dateArgs(asked, context, now)

  if (/goiter|လည်ပင်း|ဂွိုက်တာ|ဂွိုင်တာ/i.test(asked)) {
    return {
      name: 'group_field',
      args: {
        collection: 'antenatal_visits',
        field: 'goiterStatus',
        chart: 'donut',
        ...place,
        ...dates
      }
    }
  }

  if (/waiting for approval|midwives are waiting|approval စောင့်/i.test(asked)) {
    return { name: 'find_users', args: { role: 'Midwife', approved: 'false', ...place } }
  }

  if (/\banc\b|antenatal|ကိုယ်ဝန်ဆောင်|ကိုယ်ဝန်/i.test(asked)) {
    return {
      name: 'query_dashboard',
      args: {
        metricKey: 'anc_clients',
        dimension: 'month',
        chart: 'trend',
        periodMode: 'months',
        ...place,
        ...(dates.startDate ? dates : allTimeRange(now))
      }
    }
  }

  if (/how many clients this year|clients this year|ယခုနှစ်.*လူနာ|ဒီနှစ်.*လူနာ/i.test(asked)) {
    return {
      name: 'query_dashboard',
      args: {
        metricKey: 'total_clients',
        dimension: 'month',
        chart: 'trend',
        ...place,
        ...(dates.startDate ? dates : allTimeRange(now))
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
  if (!next.facilityCode && !next.facilityName && !next.township && !next.region) {
    Object.assign(next, placeArgs(question, context))
  }
  if (name === 'query_dashboard' && (!next.startDate || !next.endDate)) {
    const period = mentionsThisYear(question) || asksForThisPeriod(question)
      ? (dateArgs(question, context, now).startDate ? dateArgs(question, context, now) : thisYearRange(now))
      : allTimeRange(now)
    next.startDate = next.startDate || period.startDate
    next.endDate = next.endDate || period.endDate
    next.periodMode = next.periodMode || period.periodMode
  }
  if (name !== 'query_dashboard' && (mentionsThisYear(question) || asksForThisPeriod(question))) {
    const dates = dateArgs(question, context, now)
    if (!next.startDate || !next.endDate) Object.assign(next, dates.startDate ? dates : thisYearRange(now))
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
  if (/took too long/i.test(message)) {
    return 'The assistant model took too long. Ask for a count, ANC, Goiter, or midwives waiting for approval.'
  }
  return ''
}

module.exports = {
  DEFAULT_REGION,
  todayInYangon,
  thisYearRange,
  allTimeRange,
  facilityMentioned,
  planQuestion,
  fillToolArgs,
  answerText,
  describeModelError
}
