(function (global) {
  'use strict'

  var SUGGESTIONS = [
    'Chart ANC visits by facility last month',
    'How many mothers and babies?',
    'Show total deliveries last year'
  ]

  var MAX_PENDING = 3
  var REQUEST_TIMEOUT_MS = 120000
  var chartLibrary
  var watching = false

  var text = function (value) {
    return String(value || '').trim()
  }

  var isSuperAdmin = function (role) {
    return text(role).toLowerCase().replace(/\s+/g, ' ') === 'super admin'
  }

  var callableUrl = function (name) {
    var configured = global.firebaseConfig && firebaseConfig.functionUrls || {}
    if (configured[name]) return configured[name]
    var projectId = global.firebaseConfig && firebaseConfig.projectId
    if (!projectId && global.firebase && firebase.app) projectId = firebase.app().options.projectId
    return projectId
      ? 'https://us-central1-' + encodeURIComponent(projectId) +
        '.cloudfunctions.net/' + encodeURIComponent(name)
      : ''
  }

  var dashboardContext = function () {
    var value = function (id) {
      var element = document.getElementById(id)
      return element ? text(element.value) : ''
    }
    var facility = document.getElementById('dashboardFacility')
    var facilityName = ''
    if (facility && facility.selectedOptions && facility.selectedOptions[0] && facility.value) {
      facilityName = text(facility.selectedOptions[0].textContent)
    }
    return {
      startDate: value('dashboardStartDate'),
      endDate: value('dashboardEndDate'),
      region: value('dashboardRegion'),
      township: value('dashboardTownship'),
      facilityCode: value('dashboardFacility'),
      facilityName: facilityName
    }
  }

  var ensureCharts = function () {
    if (global.ApexCharts) return Promise.resolve()
    if (chartLibrary) return chartLibrary
    chartLibrary = new Promise(function (resolve, reject) {
      var script = document.createElement('script')
      script.src = 'js/vendor/apexcharts.min.js'
      script.onload = function () { resolve() }
      script.onerror = function () {
        chartLibrary = null
        reject(new Error('Chart library failed to load.'))
      }
      document.head.appendChild(script)
    })
    return chartLibrary
  }

  var unitFor = function (message) {
    var titleUnit = /\((%|g|visits per client|category entries)\)$/.exec(text(message.chart && message.chart.title))
    return text(message.unit || (message.chart && message.chart.unit) || (titleUnit && titleUnit[1]))
  }

  var withUnit = function (value, unit) {
    return String(value) + (unit === '%' ? '%' : unit ? ' ' + unit : '')
  }

  var renderChart = function (host, chart, groups, unit, charts) {
    if (!chart || !groups || !groups.length || !global.ApexCharts) return
    var labels = groups.map(function (group) { return group.label })
    var counts = groups.map(function (group) { return Number(group.count) || 0 })
    var type = chart.type === 'donut' ? 'donut' : chart.type === 'trend' ? 'line' : 'bar'
    var options = {
      chart: { type: type, height: 260, toolbar: { show: false }, fontFamily: 'inherit' },
      series: type === 'donut' ? counts : [{ name: chart.title || 'Count', data: counts }],
      colors: ['#047857', '#0f766e', '#b45309', '#64748b', '#0369a1'],
      dataLabels: { enabled: type === 'donut' },
      legend: { position: 'bottom' },
      stroke: { curve: 'smooth', width: type === 'line' ? 3 : 0 }
    }
    if (type === 'donut') options.labels = labels
    else {
      options.xaxis = { categories: labels }
      if (unit) options.yaxis = { title: { text: unit } }
    }
    var plot = new global.ApexCharts(host, options)
    charts.push(plot)
    return plot.render()
  }

  var rowLabel = function (row) {
    return row.name || row.displayName || row.midwife_name || row.email || row.patient_id || row.id || 'Record'
  }

  var renderMessage = function (article, message, kind, charts, isCurrent) {
    article.textContent = ''
    article.className = 'assistant-message assistant-message--' + kind
    var unit = unitFor(message)
    var body = document.createElement('p')
    body.textContent = message.answer || message.question || ''
    article.appendChild(body)
    if (kind === 'assistant' && message.value != null && message.value !== '') {
      var value = document.createElement('p')
      value.className = 'assistant-value'
      value.textContent = withUnit(message.value, unit)
      article.appendChild(value)
    }
    if (message.groups && message.groups.length) {
      var list = document.createElement('ul')
      list.className = 'assistant-groups'
      message.groups.forEach(function (group) {
        var item = document.createElement('li')
        var label = document.createElement('span')
        label.textContent = group.label
        var count = document.createElement('strong')
        count.textContent = withUnit(group.count, group.unit || unit) +
          (group.percent == null ? '' : ' (' + group.percent + '%)')
        item.appendChild(label)
        item.appendChild(count)
        list.appendChild(item)
      })
      article.appendChild(list)
    }
    if (message.rows && message.rows.length) {
      var rows = document.createElement('ul')
      rows.className = 'assistant-rows'
      message.rows.forEach(function (row) {
        var item = document.createElement('li')
        item.textContent = rowLabel(row)
        rows.appendChild(item)
      })
      article.appendChild(rows)
    }
    if (message.notice) {
      var notice = document.createElement('p')
      notice.className = 'assistant-notice'
      notice.textContent = message.notice
      article.appendChild(notice)
    }
    if (message.chart && message.groups && message.groups.length) {
      var host = document.createElement('div')
      host.className = 'assistant-chart'
      article.appendChild(host)
      ensureCharts().then(function () {
        if (isCurrent()) return renderChart(host, message.chart, message.groups, unit, charts)
      }).catch(function () {
        if (!isCurrent()) return
        var error = document.createElement('p')
        error.className = 'assistant-error'
        error.textContent = 'The chart could not be drawn. The counts above are still the verified result.'
        article.appendChild(error)
      })
    }
  }

  var callAssistant = async function (user, question, context, signal, canSend) {
    var token = await user.getIdToken()
    if (!canSend()) throw new Error('The request is no longer active.')
    var url = callableUrl('askDashboardAssistant')
    if (!url) throw new Error('Assistant service URL is not configured.')
    var response = await fetch(url, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      signal: signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token
      },
      body: JSON.stringify({
        data: {
          question: question,
          context: context
        }
      })
    })
    var body = await response.json().catch(function () { return null })
    if (response.status === 504 || (body && body.error && body.error.status === 'DEADLINE_EXCEEDED')) {
      throw new Error('This question timed out. Please try asking it again.')
    }
    if (!body) throw new Error('The assistant returned an unreadable response. Please ask again.')
    if (!response.ok || (body.error && body.error.status)) {
      throw new Error(body.error && body.error.message || 'The assistant is unavailable.')
    }
    return body.result || body
  }

  var mount = function (button, user) {
    var active = true
    var requests = new Set()
    var charts = []
    var isCurrent = function () { return active && firebase.auth().currentUser === user }
    var backdrop = document.createElement('div')
    backdrop.className = 'assistant-backdrop'
    backdrop.hidden = true
    var panel = document.createElement('section')
    panel.className = 'assistant-panel'
    panel.hidden = true
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-modal', 'true')
    panel.setAttribute('aria-labelledby', 'assistantTitle')
    panel.innerHTML = [
      '<header class="assistant-header">',
      '<div><h2 id="assistantTitle">Ask</h2>',
      '<p>Answers come from the live records.</p></div>',
      '<button type="button" class="assistant-close" aria-label="Close">×</button>',
      '</header>',
      '<div class="assistant-suggestions"></div>',
      '<div class="assistant-log" aria-live="polite"></div>',
      '<p class="assistant-capacity" role="status" hidden></p>',
      '<form class="assistant-form">',
      '<label class="visually-hidden" for="assistantQuestion">Question</label>',
      '<textarea id="assistantQuestion" name="question" rows="2" required placeholder="Ask about patients, visits, or accounts"></textarea>',
      '<button type="submit" class="assistant-send">Ask</button>',
      '</form>'
    ].join('')
    document.body.appendChild(backdrop)
    document.body.appendChild(panel)

    var suggestions = panel.querySelector('.assistant-suggestions')
    var log = panel.querySelector('.assistant-log')
    var form = panel.querySelector('form')
    var input = panel.querySelector('textarea')
    var send = panel.querySelector('.assistant-send')
    var capacity = panel.querySelector('.assistant-capacity')
    capacity.textContent = 'Three questions are in progress. You can ask again when one finishes.'
    var lastFocus = button

    var chips = SUGGESTIONS.map(function (question) {
      var chip = document.createElement('button')
      chip.type = 'button'
      chip.className = 'assistant-suggestion'
      chip.textContent = question
      chip.addEventListener('click', function () {
        ask(question)
      })
      suggestions.appendChild(chip)
      return chip
    })

    var setOpen = function (open) {
      backdrop.hidden = !open
      panel.hidden = !open
      button.setAttribute('aria-expanded', open ? 'true' : 'false')
      if (open) {
        lastFocus = document.activeElement || button
        input.focus()
      } else if (lastFocus && lastFocus.focus) {
        lastFocus.focus()
      }
    }

    var updateCapacity = function () {
      var full = requests.size >= MAX_PENDING
      send.disabled = full
      chips.forEach(function (chip) { chip.disabled = full })
      capacity.hidden = !full
    }

    var ask = async function (question) {
      if (!isCurrent() || requests.size >= MAX_PENDING) return
      var context = dashboardContext()
      var prompt = document.createElement('article')
      renderMessage(prompt, { question: question }, 'user')
      var reply = document.createElement('article')
      renderMessage(reply, {
        answer: 'Calculating this from the live records. Please wait.'
      }, 'assistant')
      reply.classList.add('assistant-message--pending')
      log.appendChild(prompt)
      log.appendChild(reply)
      log.scrollTop = log.scrollHeight
      var controller = global.AbortController ? new global.AbortController() : null
      var timer
      var cancel
      var deadline = new Promise(function (_, reject) {
        cancel = function () {
          reject(new Error('This question timed out. Please try asking it again.'))
          if (controller) controller.abort()
          requests.delete(cancel)
        }
        timer = global.setTimeout(cancel, REQUEST_TIMEOUT_MS)
      })
      requests.add(cancel)
      updateCapacity()
      var canSend = function () { return isCurrent() && requests.has(cancel) }
      try {
        var result = await Promise.race([
          callAssistant(user, question, context, controller ? controller.signal : undefined, canSend),
          deadline
        ])
        if (isCurrent()) renderMessage(reply, result, 'assistant', charts, isCurrent)
      } catch (error) {
        if (!isCurrent()) return
        var message = error && error.message
        if (!message || /failed to fetch|load failed|ERR_CONNECTION|network/i.test(message)) {
          message = 'Could not reach the assistant. Check your connection and try again.'
        } else if (/deadline.exceeded|deadline exceeded/i.test(message)) {
          message = 'This question timed out. Please try asking it again.'
        }
        renderMessage(reply, { answer: message }, 'assistant')
      } finally {
        global.clearTimeout(timer)
        requests.delete(cancel)
        if (isCurrent()) updateCapacity()
      }
    }

    var togglePanel = function () { if (isCurrent()) setOpen(panel.hidden) }
    button.addEventListener('click', togglePanel)
    panel.querySelector('.assistant-close').addEventListener('click', function () { setOpen(false) })
    backdrop.addEventListener('click', function () { setOpen(false) })
    var onKeydown = function (event) {
      if (event.key === 'Escape' && !panel.hidden) setOpen(false)
    }
    document.addEventListener('keydown', onKeydown)
    form.addEventListener('submit', function (event) {
      event.preventDefault()
      var question = text(input.value)
      if (!question || send.disabled || !isCurrent()) return
      input.value = ''
      ask(question)
    })
    return function () {
      active = false
      requests.forEach(function (cancel) { cancel() })
      button.removeEventListener('click', togglePanel)
      document.removeEventListener('keydown', onKeydown)
      button.setAttribute('aria-expanded', 'false')
      charts.forEach(function (chart) {
        try { chart.destroy() } catch (error) { /* Rendering may still be in progress. */ }
      })
      panel.remove()
      backdrop.remove()
    }
  }

  var watch = function () {
    var buttons = Array.prototype.slice.call(document.querySelectorAll('[data-assistant-button]'))
    if (watching || !buttons.length || !global.firebase || !firebase.auth) return
    watching = true
    var cleanups = []
    var generation = 0
    firebase.auth().onAuthStateChanged(function (user) {
      var current = ++generation
      cleanups.forEach(function (cleanup) { cleanup() })
      cleanups = []
      buttons.forEach(function (button) { button.hidden = true })
      if (!user) return
      firebase.firestore().collection('users').doc(user.uid).get().then(function (snapshot) {
        var profile = snapshot.exists ? snapshot.data() : {}
        if (generation !== current || firebase.auth().currentUser !== user || !isSuperAdmin(profile.role)) return
        buttons.forEach(function (button) {
          cleanups.push(mount(button, user))
          button.hidden = false
        })
      }).catch(function () { /* The button stays hidden when the profile cannot be read. */ })
    })
  }

  global.DashboardAssistant = {
    isSuperAdmin: isSuperAdmin,
    dashboardContext: dashboardContext,
    watch: watch
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', watch)
  } else {
    watch()
  }
})(window)
