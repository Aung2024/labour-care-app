const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

const source = fs.readFileSync(require.resolve('../js/dashboard-assistant.js'), 'utf8')
const flush = () => new Promise(resolve => setImmediate(resolve))
const deferred = () => {
  let resolve, reject
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}
const admin = { exists: true, data: () => ({ role: 'super admin' }) }

const harness = () => {
  class Element extends EventTarget {
    constructor () {
      super()
      this.children = []
      this.attrs = {}
      this.value = ''
      this.classList = { add: name => { this.className += ' ' + name } }
    }
    set innerHTML (html) {
      this.selectors = {}
      for (const match of html.matchAll(/<([a-z0-9]+)([^>]*)>/g)) {
        const node = new Element()
        this.selectors[match[1]] = node
        const cls = /class="([^"]+)"/.exec(match[2])
        if (cls) this.selectors['.' + cls[1]] = node
        this.appendChild(node)
      }
    }
    set textContent (text) { this.content = text; this.children = [] }
    get textContent () { return (this.content || '') + this.children.map(node => node.textContent).join('') }
    setAttribute (key, value) { this.attrs[key] = value }
    querySelector (selector) { return this.selectors[selector] }
    appendChild (node) { node.parent = this; this.children.push(node) }
    remove () { this.parent.children = this.parent.children.filter(child => child !== this) }
    focus () { document.activeElement = this }
    click () { if (!this.disabled) this.dispatchEvent(new Event('click')) }
  }
  const button = new Element()
  const region = new Element()
  const document = Object.assign(new EventTarget(), {
    body: new Element(), head: new Element(), readyState: 'complete',
    createElement: () => new Element(),
    getElementById: id => id === 'dashboardRegion' ? region : null,
    querySelectorAll: () => [button]
  })
  const reads = []
  const calls = []
  const timers = new Map()
  const auth = { onAuthStateChanged: cb => { auth.change = cb } }
  const window = {
    document, AbortController, firebaseConfig: { projectId: 'test' },
    firebase: {
      auth: () => auth,
      firestore: () => ({ collection: () => ({ doc: () => ({ get: () => {
        const read = deferred()
        reads.push(read)
        return read.promise
      } }) }) })
    },
    fetch: (_, options) => {
      const request = Object.assign(deferred(), JSON.parse(options.body).data, { signal: options.signal })
      calls.push(request)
      return request.promise
    },
    setTimeout: (callback, ms) => { assert.ok(ms > 0); timers.set(callback, ms); return callback },
    clearTimeout: callback => timers.delete(callback)
  }
  vm.runInNewContext(source, { ...window, window })
  const change = user => { auth.currentUser = user; auth.change(user) }
  const login = async (getIdToken = async () => 'token') => {
    change({ uid: 'admin', getIdToken })
    reads.at(-1).resolve(admin)
    await flush()
    button.click()
    const panel = document.body.children.at(-1)
    const input = panel.querySelector('textarea')
    return {
      input, log: panel.querySelector('.assistant-log'), send: panel.querySelector('.assistant-send'),
      chips: panel.querySelector('.assistant-suggestions').children,
      capacity: panel.querySelector('.assistant-capacity'), close: panel.querySelector('.assistant-close'),
      ask: question => {
        input.value = question
        panel.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
      }
    }
  }
  return { document, window, change, login, calls, timers, reads, button, region }
}

const succeed = (call, result) => call.resolve({ ok: true, json: async () => ({ result }) })

test('independent requests settle in their original cards and never overwrite a draft or move focus', async () => {
  const app = harness()
  const ui = await app.login()
  assert.deepEqual(ui.chips.map(node => node.textContent), [
    'Chart ANC visits by facility last month', 'How many mothers and babies?', 'Show total deliveries last year'
  ])
  app.region.value = 'North'
  ui.ask('First')
  app.region.value = 'South'
  ui.ask('Second')
  ui.input.value = 'draft'
  ui.chips[1].click()
  ui.chips[0].click()
  ui.ask('Fourth draft')
  await flush()
  assert.equal(app.calls.length, 3)
  assert.equal(ui.input.value, 'Fourth draft')
  assert.equal(ui.send.disabled, true)
  assert.equal(ui.capacity.hidden, false)
  assert.deepEqual(app.calls.map(call => call.context.region), ['North', 'South', 'South'])
  const cards = ui.log.children.slice()
  ui.close.click()
  app.calls[1].reject(new TypeError('Load failed'))
  await flush()
  assert.match(cards[3].textContent, /check your connection/i)
  assert.match(cards[1].className, /pending/)
  assert.doesNotMatch(cards[3].className, /pending/)
  assert.equal(ui.send.disabled, false)
  succeed(app.calls[2], { answer: 'Third result' })
  succeed(app.calls[0], { answer: 'First result', value: 0, chart: { title: 'Coverage (%)' }, groups: [{ label: 'South', count: 0 }] })
  await flush()
  assert.deepEqual(ui.log.children, cards)
  assert.deepEqual(cards.map(card => card.textContent), [
    'First', 'First result0%South0%', 'Second', cards[3].textContent, 'How many mothers and babies?', 'Third result'
  ])
  assert.equal(ui.input.value, 'Fourth draft')
  assert.equal(app.document.activeElement, app.button)
  assert.equal(app.timers.size, 0)
})

test('timeouts abort only the expired request, ignore late results and do not send after token timeout', async () => {
  const app = harness()
  const token = deferred()
  let tokens = 0
  const ui = await app.login(() => ++tokens === 2 ? token.promise : Promise.resolve('token'))
  ui.ask('Slow response')
  ui.ask('Slow token')
  ui.ask('Fast response')
  await flush()
  const [first, second] = app.timers.keys()
  first()
  second()
  await flush()
  assert.equal(app.calls[0].signal.aborted, true)
  assert.equal(app.calls[1].signal.aborted, false)
  assert.equal(ui.send.disabled, false)
  token.resolve('late token')
  succeed(app.calls[0], { answer: 'Late answer' })
  succeed(app.calls[1], { answer: 'Fast answer' })
  await flush()
  assert.equal(app.calls.length, 2)
  assert.match(ui.log.children[1].textContent, /timed out/i)
  assert.match(ui.log.children[3].textContent, /timed out/i)
  assert.equal(ui.log.children[5].textContent, 'Fast answer')
  assert.equal(app.timers.size, 0)
})

test('auth changes invalidate profile reads, requests, draft, history and delayed charts', async () => {
  const app = harness()
  app.change({ uid: 'stale-admin' })
  app.change({ uid: 'midwife' })
  app.reads[1].resolve({ exists: true, data: () => ({ role: 'midwife' }) })
  app.reads[0].resolve(admin)
  await flush()
  assert.equal(app.button.hidden, true)
  const old = await app.login()
  old.ask('Chart')
  old.ask('Clinical activity')
  old.input.value = 'Old draft'
  await flush()
  succeed(app.calls[0], { answer: 'Old data', chart: { type: 'bar' }, groups: [{ label: 'A', count: 5 }] })
  await flush()
  app.change(null)
  assert.equal(app.button.hidden, true)
  assert.equal(app.calls[1].signal.aborted, true)
  assert.equal(app.document.body.children.length, 0)
  const fresh = await app.login()
  let charts = 0
  app.window.ApexCharts = class { constructor () { charts++ } render () {} }
  app.document.head.children[0].onload()
  succeed(app.calls[1], { answer: 'Stale data' })
  await flush()
  assert.equal(charts, 0)
  assert.equal(fresh.input.value, '')
  assert.equal(fresh.log.children.length, 0)
  assert.equal(app.timers.size, 0)
  fresh.ask('New question')
  await flush()
  succeed(app.calls[2], { answer: 'New answer' })
  await flush()
  assert.equal(fresh.log.children[1].textContent, 'New answer')
})
