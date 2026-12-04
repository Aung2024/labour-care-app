(function (global) {
  'use strict'

  var SUGGESTIONS = [
    'How many clients this year?',
    'Goiter yes and no percentages for Pyinmana General Hospital',
    'Which midwives are waiting for approval?'
  ]

  var charts = []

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
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script')
      script.src = 'js/vendor/apexcharts.min.js'
      script.onload = function () { resolve() }
      script.onerror = function () { reject(new Error('Chart library failed to load.')) }
      document.head.appendChild(script)
    })
  }

  var destroyCharts = function () {
    charts.forEach(function (chart) {
      try { chart.destroy() } catch (error) { /* The panel is closing. */ }
    })
    charts = []
  }

  var renderChart = function (host, chart, groups) {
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
    else options.xaxis = { categories: labels }
    var plot = new global.ApexCharts(host, options)
    charts.push(plot)
    plot.render()
  }

  var rowLabel = function (row) {
    return row.name || row.displayName || row.midwife_name || row.email || row.patient_id || row.id || 'Record'
  }

  var appendMessage = function (log, message, kind) {
    var article = document.createElement('article')
    article.className = 'assistant-message assistant-message--' + kind
    var body = document.createElement('p')
    body.textContent = message.answer || message.question || ''
    article.appendChild(body)
    if (kind === 'assistant' && message.value != null && message.value !== '') {
      var value = document.createElement('p')
      value.className = 'assistant-value'
      value.textContent = String(message.value)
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
        count.textContent = group.percent == null
          ? String(group.count)
          : group.count + ' (' + group.percent + '%)'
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
        renderChart(host, message.chart, message.groups)
      }).catch(function () {
        var error = document.createElement('p')
        error.className = 'assistant-error'
        error.textContent = 'The chart could not be drawn. The counts above are still the verified result.'
        article.appendChild(error)
      })
    }
    log.appendChild(article)
    log.scrollTop = log.scrollHeight
    return article
  }

  var callAssistant = async function (question) {
    if (!global.firebase || !firebase.auth || !firebase.auth().currentUser) {
      throw new Error('Your session has expired.')
    }
    var token = await firebase.auth().currentUser.getIdToken()
    var url = callableUrl('askDashboardAssistant')
    if (!url) throw new Error('Assistant service URL is not configured.')
    var response = await fetch(url, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token
      },
      body: JSON.stringify({
        data: {
          question: question,
          context: dashboardContext()
        }
      })
    })
    var body = await response.json().catch(function () { return {} })
    if (!response.ok || (body.error && body.error.status)) {
      throw new Error(body.error && body.error.message || 'The assistant is unavailable.')
    }
    return body.result || body
  }

  var mount = function (button) {
    if (!button || button.dataset.assistantReady === 'true') return
    button.dataset.assistantReady = 'true'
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
    var lastFocus = button

    SUGGESTIONS.forEach(function (question) {
      var chip = document.createElement('button')
      chip.type = 'button'
      chip.className = 'assistant-suggestion'
      chip.textContent = question
      chip.addEventListener('click', function () {
        input.value = question
        form.requestSubmit()
      })
      suggestions.appendChild(chip)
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

    var ask = async function (question) {
      appendMessage(log, { question: question }, 'user')
      var pending = appendMessage(log, {
        answer: 'Calculating this from the live records. Please wait.'
      }, 'assistant')
      pending.classList.add('assistant-message--pending')
      send.disabled = true
      try {
        var result = await callAssistant(question)
        pending.remove()
        appendMessage(log, result, 'assistant')
      } catch (error) {
        pending.remove()
        var message = error && error.message
        if (!message || message === 'Failed to fetch' || /ERR_CONNECTION|network/i.test(message)) {
          message = 'The assistant did not finish in time. Please ask again.'
        }
        appendMessage(log, { answer: message }, 'assistant')
      } finally {
        send.disabled = false
        input.focus()
      }
    }

    button.addEventListener('click', function () { setOpen(panel.hidden) })
    panel.querySelector('.assistant-close').addEventListener('click', function () { setOpen(false) })
    backdrop.addEventListener('click', function () { setOpen(false) })
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !panel.hidden) setOpen(false)
    })
    form.addEventListener('submit', function (event) {
      event.preventDefault()
      var question = text(input.value)
      if (!question || send.disabled) return
      input.value = ''
      ask(question)
    })
  }

  var showForAdmin = function (button) {
    button.hidden = false
    mount(button)
  }

  var watch = function () {
    var buttons = Array.prototype.slice.call(document.querySelectorAll('[data-assistant-button]'))
    if (!buttons.length || !global.firebase || !firebase.auth) return
    firebase.auth().onAuthStateChanged(function (user) {
      if (!user) return
      firebase.firestore().collection('users').doc(user.uid).get().then(function (snapshot) {
        var profile = snapshot.exists ? snapshot.data() : {}
        if (!isSuperAdmin(profile.role)) return
        buttons.forEach(showForAdmin)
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
