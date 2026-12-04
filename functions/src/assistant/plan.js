'use strict'

const { FACILITIES } = require('./facilities')
const { ToolError } = require('./tools')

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

const invalidScope = (message) => { throw new ToolError('invalid-argument', message) }
const dateHelp = 'Specify this or last month/year, a calendar year, or an exact YYYY-MM-DD date range.'
const placeHelp = 'Specify one listed facility, township, or Nay Pyi Taw.'
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const namedPattern = (name) => new RegExp(`(?<![a-z0-9])${escapeRegex(normalize(name))}(?![a-z0-9])`, 'i')
const facilityAliases = FACILITIES.filter(({ name_en }) => name_en !== 'Other').map((facility) => {
  const stem = facility.name_en.replace(/ \(\d+ Bedded\)$/i, '')
  return { facility, patterns: [...new Set([facility.name_en, stem])].map(namedPattern) }
})
const facilityHits = (text) => facilityAliases.filter(({ patterns }) => patterns.some((pattern) => pattern.test(text)))
const facilityMentioned = (question) => {
  const hits = facilityHits(normalize(question))
  return hits.length === 1 ? hits[0].facility.name_en : ''
}
const townships = [...new Set(FACILITIES.map((facility) => facility.township).filter(Boolean))]
const dateString = (date) => date.toISOString().slice(0, 10)
const isDate = (date) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const parsed = new Date(`${date}T00:00:00Z`)
  return Number.isFinite(parsed.valueOf()) && dateString(parsed) === date
}

// Remove only the scope we actually understood. Never inherit displayed filters implicitly.
const readScope = (question, context, now) => {
  let text = normalize(question).replace(/[၀-၉]/g, (digit) => String(digit.charCodeAt(0) - 0x1040))
  let place
  let dates
  const setPlace = (args) => {
    if (place) invalidScope(placeHelp)
    place = args
    return '\x00'
  }
  const setDates = (startDate, endDate, periodMode = 'months') => {
    if (dates || !isDate(startDate) || !isDate(endDate) || startDate > endDate) invalidScope(dateHelp)
    dates = { startDate, endDate, periodMode }
    return '\x00'
  }
  const hits = facilityHits(text)
  if (hits.length > 1) invalidScope(placeHelp)
  for (const { facility, patterns } of hits) {
    const pattern = patterns.find((item) => item.test(text))
    text = text.replace(pattern, () => setPlace({ facilityName: facility.name_en }))
  }
  text = text.replace(/\bthis (?:facility|hospital|township)\b|ဒီ(?:ဆေးရုံ|ဌာန|မြို့နယ်)/g, (phrase) => {
    if (/township|မြို့နယ်/.test(phrase)) {
      if (context.township) return setPlace({ township: context.township })
    } else {
      if (context.facilityCode) return setPlace({ facilityCode: context.facilityCode })
      if (context.facilityName) return setPlace({ facilityName: context.facilityName })
    }
    invalidScope(placeHelp)
  })
  for (const township of townships) {
    text = text.replace(new RegExp(`${namedPattern(township).source}(?: township\\b)?`), () => setPlace({ township }))
  }
  text = text.replace(/\b(?:nay pyi taw|naypyitaw|npt)\b(?: region\b)?|နေပြည်တော်/g, () => setPlace({ region: DEFAULT_REGION }))
  const today = todayInYangon(now)
  const [year, month] = today.split('-').map(Number)
  const monthStart = (offset, day = 1) => dateString(new Date(Date.UTC(year, month - 1 + offset, day)))
  text = text.replace(/\b(?:this period|this range)\b|ဒီကာလ/g, () => setDates(context.startDate, context.endDate))
  text = text.replace(/\ball[ -]time\b|ကာလအားလုံး/g, () => setDates(ALL_TIME_START, today, 'all_time'))
  text = text.replace(/\bthis year\b|(?:ယခု|ဒီ)နှစ်/g, () => setDates(`${year}-01-01`, today))
  text = text.replace(/\b(?:last|previous) year\b|မနှစ်က|ပြီးခဲ့(?:တဲ့|သည့်)နှစ်/g, () => setDates(`${year - 1}-01-01`, `${year - 1}-12-31`))
  text = text.replace(/\bthis month\b|(?:ယခု|ဒီ)လ/g, () => setDates(monthStart(0), today))
  text = text.replace(/\b(?:last|previous) month\b|ပြီးခဲ့(?:တဲ့|သည့်)လ|အရင်လ/g, () => setDates(monthStart(-1), monthStart(0, 0)))
  const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
  text = text.replace(new RegExp(`\\b(${months.join('|')})(?:\\s+((?:19|20)\\d{2}))?\\b`, 'g'), (_, name, explicitYear) => {
    const index = months.indexOf(name)
    const targetYear = Number(explicitYear || (index + 1 > month ? year - 1 : year))
    return setDates(dateString(new Date(Date.UTC(targetYear, index, 1))), dateString(new Date(Date.UTC(targetYear, index + 1, 0))))
  })
  text = text.replace(/(?<![\d/-])(\d{4}-\d{2}-\d{2})\s*(?:to|through|until|–|မှ)\s*(\d{4}-\d{2}-\d{2})(?![\d/-])/g,
    (_, start, end) => setDates(start, end))
  text = text.replace(/(?<![\w/-])(\d{4}-\d{2}-\d{2})(?![\w/-])/g, (_, day) => setDates(day, day))
  text = text.replace(/(?<![\w/-])((?:19|20)\d{2})(?![\w/-])(?:\s*ခုနှစ်)?/g, (_, value) => setDates(`${value}-01-01`, `${value}-12-31`))
  // Strip scope connectors only next to a consumed scope; leave unknown complements intact.
  text = text.replace(/(?:\b(?:in|at|on|during|for|from|across)\s+(?:all\s+(?:facilities\s+in\s+)?)?)?\x00(?:\s*(?:မှာ|တွင်|ကနေ|အထိ))?/g, ' ')
  return { text, place: place || { region: DEFAULT_REGION }, dates }
}

const FACILITY_DIMENSION = /\b(?:by|per|each) (?:facility|hospital)\b|\bfacility-wise\b|(?:ဆေးရုံ|ဌာန)အလိုက်/g
const MONTH_DIMENSION = /\b(?:by month|per month|monthly|month by month)\b|လစဉ်|လအလိုက်/g
const UNKNOWN_DATE = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|today|yesterday|tomorrow|week|weeks|quarter|quarters|months|years|since|before|after|during|last|previous|next)\b|\d[/-]\d|[၀-၉]|မနေ့|ယနေ့|ဒီနေ့|သီတင်းပတ်|ရက်သတ္တပတ်|ဇန်နဝါရီ|ဖေဖော်ဝါရီ|မတ်လ|ဧပြီ|မေလ|ဇွန်|ဇူလိုင်|ဩဂုတ်|စက်တင်ဘာ|အောက်တိုဘာ|နိုဝင်ဘာ|ဒီဇင်ဘာ/
const UNKNOWN_PLACE = /\b(?:hospital|clinic|facility|region|township|district|yangon|mandalay|outside|near|across)\b|ဆေးရုံ|မြို့နယ်|ရန်ကုန်|မန္တလေး|မှာ|တွင်/
const EN_FILLER = /\b(?:how|many|much|what|is|are|there|were|was|do|we|have|had|does|the|a|an|of|and|vs|versus|compare|comparison|show|me|give|number|numbers|total|totals|count|counts|registered|registration|registrations|breakdown|split|chart|graph|plot|trend|please|for|all)\b/g
const MY_FILLER = /ဘယ်နှစ်|ဘယ်နှ|ဘယ်လောက်|ဘယ်လို|စာရင်းသွင်း|မှတ်ပုံတင်|စုစုပေါင်း|အရေအတွက်|အရေတွက်|ဇယား|ပြပေးပါ|ပြပါ|ယောက်|ဦး|အကြိမ်|ကြိမ်|ခါ|ခု|ရှိ|ပါ|သလဲ|လဲ|လား|နှင့်|နဲ့|နှင့်|တွေ|များ|ကို|အတွက်/g
const lettersLeft = (text) => text.replace(EN_FILLER, '').replace(MY_FILLER, '').replace(/[\s?။၊.,!:/()–-]/g, '')
const mother = /\b(?:mothers?|moms?|mums?)\b|(?:မိခင်|အမေ)(?:တွေ|များ)?(?:က(?!လေး))?/g
const baby = /\b(?:babies|baby|children|child|newborns?)\b|(?:မွေးကင်းစကလေး|ကလေး)(?:တွေ|များ)?(?:က)?/g
const anc = /\b(?:anc|antenatal(?: care)?)\b|ကိုယ်ဝန်ဆောင်(?:စောင့်ရှောက်မှု)?|ကိုယ်ဝန်/g
const visits = /\bvisits?\b|ပြသမှု|လာရောက်မှု|အကြိမ်ရေ|အကြိမ်|ကြိမ်/g
const client = /\b(?:clients?|patients?)\b|လူနာ/g
const delivery = /\b(?:deliveries|delivery)\b|မီးဖွားမှု|မီးဖွား|မွေးဖွားမှု|မွေးဖွား/g
const tb = /\btb\b|tuberculosis|တီဘီ(?:ရောဂါ)?/gi
const tbRate = /\b(?:percentage|percent|proportion|rate|share)\b|ရာခိုင်နှုန်း|နှုန်း|%/g
const tbClarification = (question) => /[\u1000-\u109f]/.test(question)
  ? 'ANC မှတ်တမ်းမှာ တီဘီလက္ခဏာရှိ သို့မဟုတ် တီဘီသံသယရှိလို့ မှတ်သားထားတဲ့ မိခင်ဦးရေကို ပြနိုင်ပါတယ်။ တီဘီအတည်ပြုလူနာဦးရေကို ဒီအချက်အလက်ကနေ မတွက်နိုင်ပါ။'
  : 'The ANC indicator counts clients with recorded TB symptoms or suspected TB. It cannot verify confirmed TB diagnoses or additional clinical filters. Try “How many ANC clients were flagged for TB?”'
const matchesOnly = (text, ...patterns) => !lettersLeft(patterns.reduce((value, pattern) => value.replace(pattern, ''), text))
const has = (text, pattern) => text.search(pattern) >= 0

const ensureNoUnknownScope = (text, checkComplements = true) => {
  const residue = text.replace(FACILITY_DIMENSION, '').replace(MONTH_DIMENSION, '')
    .replace(/\bby (?:township|region)\b|\bat (?:least|birth)\b|\bfor approval\b|\b(?:for|in) (?:high[- ]risk|pregnant|registered)\b/g, '')
  if (UNKNOWN_DATE.test(residue)) invalidScope(dateHelp)
  if (UNKNOWN_PLACE.test(residue) || (checkComplements && /\b(?:in|at|from|for)\s+(?!(?:anc|antenatal|pnc|clients?|patients?|mothers?|babies|midwives)\b)\w/.test(residue))) invalidScope(placeHelp)
}

const planQuestion = (question, context = {}, now = new Date()) => {
  const { text, place, dates } = readScope(question, context, now)
  const byFacility = has(text, FACILITY_DIMENSION)
  const byMonth = has(text, MONTH_DIMENSION)
  if (byFacility && byMonth) {
    if (has(text, tb)) invalidScope('Choose either a facility breakdown or a monthly trend.')
    return null
  }
  const asked = text.replace(FACILITY_DIMENSION, '').replace(MONTH_DIMENSION, '')
  const args = { ...place, ...dates }
  const dashboard = (metricKey) => ({
    name: 'query_dashboard',
    args: {
      metricKey,
      ...(metricKey === 'registration_split' ? {} : { dimension: byFacility ? 'facility' : 'month' }),
      chart: metricKey === 'registration_split' ? 'donut' : byFacility ? 'bar' : 'trend',
      ...place,
      ...(dates || allTimeRange(now))
    }
  })
  if (has(asked, tb)) {
    // No model fallback for an unsupported TB qualifier: suspected and confirmed
    // disease are not interchangeable, regardless of how the question is phrased.
    const descriptors = /\b(?:with|flagged|suspected|symptoms?|pregnant|women|cases?|among|had|has)\b|မေမေ|ဖြစ်နေ(?:တဲ့|သော|သည့်)?|ဖြစ်(?:တဲ့|သော|သည့်)?|ရှိ(?:တဲ့|သော|သည့်)|သံသယ|လက္ခဏာ|ရောဂါ/g
    if (!matchesOnly(asked, tb, tbRate, mother, anc, client, descriptors)) {
      invalidScope(tbClarification(question))
    }
    const plan = dashboard('anc_tb')
    plan.args.statistic = has(asked, tbRate) ? 'percentage' : 'count'
    return plan
  }
  if (has(asked, /goiter|ဂွိုက်တာ|ဂွိုင်တာ|လည်ပင်းကြီး/) &&
    matchesOnly(asked, /\b(?:goiter|yes|no|unknown|percentages?|percent|and)\b|လည်ပင်းကြီး|ဂွိုက်တာ|ဂွိုင်တာ|ရာခိုင်နှုန်း/g) && !byFacility && !byMonth) {
    return { name: 'group_field', args: { collection: 'antenatal_visits', field: 'goiterStatus', chart: 'donut', ...args } }
  }
  if (/^(?:which )?midwives (?:are )?waiting for approval[?\s.]*$/.test(asked.trim()) ||
    /^(?:approval စောင့်)[?\s။]*$/.test(asked.trim())) {
    if (dates || byFacility || byMonth) return null
    return { name: 'find_users', args: { role: 'Midwife', approved: 'false', ...place } }
  }
  if (has(asked, anc) && matchesOnly(asked, anc, visits, client, /\bcases?\b/g)) {
    if (has(asked, visits) && has(asked, client)) return null
    return dashboard(has(asked, visits) ? 'anc_visits' : 'anc_clients')
  }
  if (has(asked, delivery) && matchesOnly(asked, delivery, client, /\bcompleted\b/g)) return dashboard('delivery_total')
  if ((has(asked, mother) || has(asked, baby)) && matchesOnly(asked, mother, baby, client)) {
    if (byFacility || byMonth) return null
    return dashboard('registration_split')
  }
  if ((has(asked, client) || /\bregistrations?\b/.test(asked)) && matchesOnly(asked, client)) {
    if (dates || byMonth || byFacility || /register|registration|total|chart|trend|မှတ်ပုံတင်/.test(asked)) return dashboard('total_clients')
    return { name: 'count_records', args: { collection: 'patients', ...args } }
  }
  if ([anc, mother, baby, client, delivery].some((topic) => has(asked, topic))) ensureNoUnknownScope(text, false)
  return null
}

const fillToolArgs = (name, args, context = {}, question = '', now = new Date()) => {
  const { text, place, dates } = readScope(question, context, now)
  ensureNoUnknownScope(text)
  const next = { ...args }
  // If the model also sees a place that the catalog could not resolve, don't discard it
  // and run a broader read. Unmentioned model guesses, on the other hand, are ignored.
  for (const key of ['facilityName', 'facilityCode', 'township', 'region']) {
    if (next[key] && namedPattern(next[key]).test(text)) invalidScope(placeHelp)
  }
  for (const key of ['facilityName', 'facilityCode', 'township', 'region', 'startDate', 'endDate', 'periodMode']) delete next[key]
  if (dates && (name === 'find_users' || name === 'find_patients' || (name === 'count_records' && next.collection === 'users'))) {
    invalidScope('This lookup does not support a date filter.')
  }
  return { ...next, ...place, ...(dates || (name === 'query_dashboard' ? allTimeRange(now) : {})) }
}

const answerText = (question, result) => {
  const summary = result && result.summary || ''
  if (!/[\u1000-\u109F]/.test(question)) return summary
  if (result.metricKey === 'anc_tb') {
    const period = result.period === 'all time' ? 'ကာလအားလုံး' : result.period
    const place = result.scope === DEFAULT_REGION ? 'နေပြည်တော်' : result.scope
    const count = result.value === null ? 'မတွက်နိုင်ပါ (ANC မိခင်ဦးရေ မရှိပါ)' :
      result.statistic === 'count' ? `${result.value} ဦး` : `${result.value}%`
    return `${place}၊ ${period} — ANC မှတ်တမ်းတွင် တီဘီလက္ခဏာရှိ သို့မဟုတ် တီဘီသံသယရှိဟု မှတ်သားထားသော မိခင်: ${count}။ တီဘီအတည်ပြုလူနာဦးရေ မဟုတ်ပါ။`
  }
  if (result.metricKey === 'registration_split') {
    return `${result.scope} (${result.period}) — မှတ်ပုံတင်ထားသော မိခင် ${result.groups[0].count} ဦး၊ ကလေး ${result.groups[1].count} ဦး။`
  }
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
