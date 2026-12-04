const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '../..')
const readAppFile = (relativePath) => {
  return fs.readFileSync(path.join(root, relativePath), 'utf8')
}

test('stable worker has an atomic core shell and bounded network requests', () => {
  const sw = readAppFile('service-worker.js')
  const releaseConfig = JSON.parse(readAppFile('pwa-release-config.json'))

  const requiredPaths = [
    '/index.html',
    '/login.html',
    '/home.html',
    '/list.html',
    '/offline.html',
    '/js/firebase.js',
    '/js/pwa-route-manifest.js',
    '/js/app-navigation.js',
    '/pwa-release-config.json',
    '/js/offline-store.js',
    '/js/offline-sync.js'
  ]

  requiredPaths.forEach((requiredPath) => {
    assert.match(sw, new RegExp(requiredPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  })

  assert.match(sw, /cacheInBatches\(cache, REQUIRED_SHELL\)/)
  assert.match(sw, /CACHE_BATCH_SIZE = 6/)
  assert.match(sw, new RegExp(`RELEASE_ID = '${releaseConfig.releaseId}'`))
  assert.match(sw, /required-shell-incomplete/)
  assert.match(sw, /fetchWithTimeout/)
  assert.match(sw, /AbortController/)
  assert.match(sw, /caches\.match\(cacheKey\)/)
  assert.match(sw, /caches\.match\(OFFLINE_PAGE\)/)
  assert.match(sw, /Serving offline fallback/)
  assert.match(sw, /network-error/)
  assert.match(sw, /navigationPreload\.enable/)
  assert.match(sw, /preloadResponse: event\.preloadResponse/)
  assert.match(sw, /importScripts\('\/js\/pwa-route-manifest\.js'\)/)
  assert.match(sw, /preferCache: true/)
  assert.match(sw, /WARM_ROUTES/)
  assert.match(sw, /event\.respondWith\(cacheFirst\(request\)\)/)
  assert.match(sw, /Response was delivered but could not be cached/)
  assert.doesNotMatch(sw, /skipWaiting/)
  assert.doesNotMatch(sw, /clients\.claim/)
  assert.doesNotMatch(sw, /location\.reload/)
})

test('worker bypasses sensitive and non-app traffic', () => {
  const sw = readAppFile('service-worker.js')

  assert.match(sw, /request\.method !== 'GET'/)
  assert.match(sw, /requestUrl\.origin !== self\.location\.origin/)
  assert.match(sw, /firebase\.runtime-config\.json/)
  assert.match(sw, /pathname === '\/api'/)
  assert.match(sw, /pathname\.startsWith\('\/api\/'\)/)
  assert.match(sw, /pathname === '\/service-worker\.js'/)
  assert.match(sw, /pwa-release-config\.json/)
})

test('registration keeps active pages stable and disables the worker on testing branch', () => {
  const registerSw = readAppFile('js/register-sw.js')
  const authGuard = readAppFile('js/auth-guard.js')

  assert.match(registerSw, /serviceWorker\.register/)
  assert.match(registerSw, /updateViaCache:\s*'none'/)
  assert.match(registerSw, /registration\.update/)
  assert.match(registerSw, /registration\.waiting/)
  assert.match(registerSw, /mnchUpdateNotice/)
  assert.match(registerSw, /Tap Update to prepare it safely/)
  assert.match(registerSw, /Update ready/)
  assert.match(registerSw, /current work will not be interrupted/)
  assert.match(registerSw, /mnchServiceWorkerUpdateAcknowledged/)
  assert.match(registerSw, /hasAcknowledgedUpdate/)
  assert.match(registerSw, /clearAcknowledgedUpdate/)
  assert.doesNotMatch(registerSw, /Dismiss/)
  assert.match(registerSw, /SERVICE_WORKER_ENABLED\s*=\s*false/)
  assert.match(registerSw, /pwa-release-config\.json/)
  assert.match(registerSw, /setTimeout\(function \(\) \{[\s\S]*1500/)
  assert.match(registerSw, /registration\.unregister/)
  assert.match(registerSw, /hadControllingWorker/)
  assert.match(registerSw, /deleteAppCaches/)
  assert.match(registerSw, /addEventListener\('load', cleanAfterLoad/)
  assert.match(registerSw, /setTimeout\(cleanAfterLoad, 5000\)/)
  assert.doesNotMatch(registerSw, /controllerchange/)
  assert.doesNotMatch(registerSw, /location\.reload/)
  assert.doesNotMatch(authGuard, /serviceWorker|getRegistrations|caches\.keys/)
})

test('Firestore does not persist Chrome-only state or suppress unrelated reads', () => {
  const firebaseInit = readAppFile('js/firebase.js')
  const dashboardData = readAppFile('js/dashboard-data.js')

  assert.doesNotMatch(firebaseInit, /enablePersistence\s*\(/)
  assert.doesNotMatch(firebaseInit, /firestoreBackendUnavailableUntil/)
  assert.doesNotMatch(firebaseInit, /noteFirestoreBackendIssue/)
  assert.match(firebaseInit, /navigator\.onLine === false/)
  assert.doesNotMatch(dashboardData, /noteFirestoreBackendIssue/)
})

test('route manifest covers home and clinical navigation targets', () => {
  const manifestSource = readAppFile('js/pwa-route-manifest.js')
  const navigation = readAppFile('js/app-navigation.js')

  assert.match(manifestSource, /"\/list\.html"/)
  assert.match(manifestSource, /"\/patient-enhanced\.html"/)
  assert.match(manifestSource, /"\/antenatal-form\.html"/)
  assert.match(navigation, /caches\.match/)
  assert.match(navigation, /showNavigationFailure/)
  assert.match(navigation, /warmRoutes/)
})

test('production config explicitly enables the worker with a versioned cache', () => {
  const releaseConfig = JSON.parse(readAppFile('pwa-release-config.json'))
  const netlify = readAppFile('netlify.toml')
  const buildScript = readAppFile('scripts/build-pwa-release.js')

  assert.equal(releaseConfig.enabled, true)
  assert.equal(releaseConfig.channel, 'production')
  assert.match(releaseConfig.releaseId, /^\d{8}-v2-offline-prod\d+$/)
  assert.match(netlify, /scripts\/generate-pwa-manifest\.js/)
  assert.match(netlify, /scripts\/build-pwa-release\.js/)
  assert.match(netlify, /PWA_RELEASE_MODE = "production"/)
  assert.match(netlify, new RegExp(`PWA_RELEASE_ID = "${releaseConfig.releaseId}"`))
  assert.match(buildScript, /PWA_RELEASE_MODE/)
  assert.match(buildScript, /PWA_RELEASE_ID/)
  assert.match(buildScript, /mode === 'production'/)
})

test('Netlify v3 retires its review cache even in a production context; release builds still enable it', (t) => {
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mnch-worker-build-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  fs.mkdirSync(path.join(tmp, 'scripts'))
  const script = path.join(tmp, 'scripts/build-pwa-release.js')
  fs.copyFileSync(path.join(root, 'scripts/build-pwa-release.js'), script)
  fs.copyFileSync(path.join(root, 'service-worker.js'), path.join(tmp, 'service-worker.js'))
  for (const [branch, enabled] of [['v3', false], ['main', true]]) {
    require('node:child_process').execFileSync(process.execPath, [script], {
      env: { ...process.env, BRANCH: branch, CONTEXT: 'production', PWA_RELEASE_MODE: 'production' }
    })
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'pwa-release-config.json'))).enabled, enabled)
  }
})

test('stable shell includes Login, Home, List, and update dependencies', () => {
  const sw = readAppFile('service-worker.js')
  const requiredPaths = [
    '/patient-enhanced.html',
    '/patient-consent.html',
    '/antenatal-form.html',
    '/js/consent-manager.js',
    '/js/session-manager.js',
    '/js/status-manager.js',
    '/js/sync-manager.js',
    '/js/ui-dialogs.js',
    '/js/service-closure.js',
    '/css/compact-app-bar.css'
  ]

  requiredPaths.forEach((requiredPath) => {
    assert.match(sw, new RegExp(requiredPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  })
})

test('common online clinical routes have optional cached page shells', () => {
  const manifest = readAppFile('js/pwa-route-manifest.js')
  const optionalRoutes = [
    '/patient-care-hub.html',
    '/high-risk-tracking.html',
    '/kmc-tracking.html',
    '/vaccine-home.html',
    '/immediate-newborn-care.html',
    '/newborn-care-page.html'
  ]

  optionalRoutes.forEach((route) => {
    assert.match(manifest, new RegExp(route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  })
})

test('offline storage allowlist supports registration and ANC only', () => {
  const offlineManager = readAppFile('js/offline-manager.js')
  const patientHub = readAppFile('patient-care-hub.html')

  assert.match(offlineManager, /pending_patients/)
  assert.match(offlineManager, /pending_anc_visits/)
  assert.match(readAppFile('js/offline-policy.js'), /supportedStores/)
  assert.match(readAppFile('js/sync-manager.js'), /isSupportedOfflineStore/)
  assert.match(readAppFile('js/offline-sync.js'), /care_team_midwife_ids/)
  assert.match(offlineManager, /isOfflineStoreSupported/)
  assert.match(offlineManager, /This feature is not available offline/)
  assert.match(patientHub, /antenatal-form\.html\?patient=/)
  assert.match(patientHub, /'postnatal'/)
  assert.match(patientHub, /'newborn'/)
})

test('entry router is synchronous and login can render before Firebase', () => {
  const index = readAppFile('index.html')
  const login = readAppFile('login.html')
  const manifest = JSON.parse(readAppFile('manifest.json'))

  assert.doesNotMatch(index, /firebase-app\.js|onAuthStateChanged/)
  assert.match(index, /localStorage\.getItem\('rememberMe'\)/)
  assert.match(index, /Date\.parse\(rawExpiry\)/)
  assert.match(index, /window\.location\.replace\(destination\)/)
  assert.equal(manifest.start_url, './index.html')

  assert.match(login, /<form id="loginForm"/)
  assert.match(login, /<script defer src="js\/vendor\/firebase-app\.js"/)
  assert.match(login, /id="continueOfflineBtn"/)
  assert.match(login, /hasValidRememberedSession/)
  assert.doesNotMatch(login, /fonts\.googleapis\.com/)
})

test('cache headers keep HTML and the worker fresh', () => {
  const netlify = readAppFile('netlify.toml')

  assert.match(netlify, /for = "\/\*\.html"[\s\S]*no-cache, must-revalidate/)
  assert.match(netlify, /for = "\/service-worker\.js"[\s\S]*no-store, no-cache, must-revalidate/)
  assert.match(netlify, /for = "\/manifest\.json"[\s\S]*no-store, no-cache, must-revalidate/)
  assert.match(netlify, /for = "\/css\/style\.css"[\s\S]*no-cache, must-revalidate/)
  assert.match(netlify, /for = "\/firebase\.runtime-config\.json"[\s\S]*no-store, no-cache/)
  assert.match(netlify, /for = "\/pwa-release-config\.json"[\s\S]*no-store, no-cache/)
})

test('offline fallback explains request failure without claiming all connectivity is lost', () => {
  const offline = readAppFile('offline.html')

  assert.match(offline, /data-fallback-reason="unknown"/)
  assert.match(offline, /This page could not be loaded/)
  assert.match(offline, /does not necessarily mean your device is fully offline/)
  assert.match(offline, /home\.html/)
})

test('offline readiness is recorded only after a completed mirror pull', () => {
  const offlineSync = readAppFile('js/offline-sync.js')
  const home = readAppFile('home.html')

  assert.match(offlineSync, /OFFLINE_READY_KEY_PREFIX/)
  assert.match(offlineSync, /markOfflineReady\(uid, patientSnaps\.length\)/)
  assert.match(home, /updateOfflineReadinessStatus/)
  assert.match(home, /typeof LabourCareOffline\.getOfflineReadiness === 'function'/)
  assert.match(home, /markHomeOfflineReadyFallback/)
  assert.match(home, /navigator\.serviceWorker\.getRegistration/)
  assert.match(home, /rememberMe/)
  assert.match(home, /Offline ready/)
  assert.match(home, /Sync required/)
})
