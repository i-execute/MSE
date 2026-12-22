'use strict'

const tg = window.Telegram?.WebApp
const main = document.querySelector('main')
const nav = document.querySelector('nav')
const statusLine = document.querySelector('#status')
const dialog = document.querySelector('dialog')
const pages = [
  [t.overview, 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
  [
    t.access,
    'M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 3 0 7M18 14q4 1 4 7',
  ],
  [t.gateway, 'M3 7l9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5'],
  [t.journal, 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3'],
  [t.system, 'M3 6h9m4 0h5M3 12h3m4 0h11M3 18h11m4 0h3M12 4h4v4h-4zM6 10h4v4H6zM14 16h4v4h-4z'],
]
let state,
  stateAt = 0,
  busy = false,
  page = 0
const esc = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const json = (v) => `<pre>${esc(JSON.stringify(v, null, 2))}</pre>`
const button = (label, action, args = {}, style = '', warning = '') =>
  `<button type="button" class="${style}" data-action="${action}" data-args="${esc(JSON.stringify(args))}" data-warning="${esc(warning)}">${esc(label)}</button>`
const line = (name, value) => `<div class="row line"><div>${esc(name)}</div><b>${esc(value)}</b></div>`
const field = (name, label, value = '', type = 'text') =>
  `<label>${label}<input required autocomplete="off" name="${name}" type="${type}" min="0" value="${esc(value)}"></label>`
const form = (action, content, label, id = '') =>
  `<form data-action="${action}" data-id="${id}">${content}<button class="primary">${label}</button></form>`
const empty = (text) => `<p class="empty">${text}</p>`
const names = { active: t.active, pending: t.pending, revoked: t.revoked }
const format = (value) => new Intl.NumberFormat('en').format(value)
const clock = (value) => new Date(value).toLocaleString('en', { dateStyle: 'short', timeStyle: 'short' })

let sessionToken, live, reconnect

async function post(path, payload) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), path === 'api/test' ? 130000 : 30000)
  try {
    const headers = { 'Content-Type': 'application/json' }
    if (sessionToken) headers.Authorization = 'Bearer ' + sessionToken
    const response = await fetch(path, {
      method: 'POST', headers, body: JSON.stringify(payload),
      signal: controller.signal, redirect: 'error', credentials: 'omit',
    })
    if (response.status === 404) {
      sessionToken = null
      live?.close()
      throw Error(t.denied)
    }
    const result = await response.json()
    if (result.error) throw Error(result.error)
    if (!response.ok) throw Error(t.unavailable)
    return result
  } catch (error) {
    if (controller.signal.aborted) throw Error(t.timeout)
    if (error instanceof TypeError || error instanceof SyntaxError) throw Error(t.unavailable)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function request(action, args = {}) {
  return post('api/' + action, args)
}

function subscribe() {
  clearTimeout(reconnect)
  live?.close()
  if (!sessionToken || document.hidden || !window.WebSocket) return
  const url = new URL('updates', location.href)
  url.protocol = 'wss:'
  const ws = new WebSocket(url)
  live = ws
  ws.onopen = () => ws.send(sessionToken)
  ws.onmessage = ({ data }) => {
    if (ws !== live || busy || !sessionToken) return
    const next = JSON.parse(data)
    if (JSON.stringify(next) === JSON.stringify(state)) return
    state = next
    stateAt = Date.now()
    if (page === 0 && !dialog.open && !state.gatewayOffline) render(false)
  }
  ws.onclose = () => {
    if (ws === live && sessionToken && !document.hidden) reconnect = setTimeout(subscribe, 5000)
  }
}

document.addEventListener('visibilitychange', subscribe)

function accessRows(pendingOnly) {
  return state.devices
    .flatMap((d) =>
      (d.accounts?.length ? d.accounts : [d]).map((a) => {
        const status = a.status || d.status
        if (pendingOnly && status !== 'pending') return ''
        const args = { device: d.deviceId, id: String(a.moodleId || '') }
        return `<article><div class="row"><b>${esc(a.name || d.name || d.deviceName || t.device)}</b><small>${esc(names[status] || status)}</small></div>
      <small>${t.moodle}${esc(args.id)} · ${esc(d.deviceName || d.deviceId)}</small>
      <small>${esc(a.site || d.site)} · ${t.today} ${esc(d.quotaUsed)} / ${esc(state.quota)}</small>
      <div class="tools">
      ${status !== 'active' ? button(t.approve, 'approve', args, 'primary') : ''}
      ${status !== 'revoked' ? button(t.revoke, 'revoke', args, 'danger', t.revokePrompt + args.id + '?') : ''}
      ${a !== d ? button(t.unlink, 'disassociate', args, '', t.unlinkPrompt + args.id + t.fromDevice) : ''}</div></article>`
      }),
    )
    .join('')
}

function overview() {
  const stats = ['active', 'pending', 'revoked'].map(
    (s) => state.devices.filter((d) => d.status === s).length,
  )
  const total = state.devices.reduce((n, d) => n + d.requests, 0)
  return `<section class="hero"><small>${t.total}</small><strong>${format(total)}</strong>
    <div class="meter">${stats.map((n) => `<i style="flex:${n};visibility:${n ? 'visible' : 'hidden'}"></i>`).join('')}</div>
    <div class="row">${stats.map((n, i) => `<div><b>${n}</b><small>${[t.activeDevices, t.pendingDevices, t.revokedDevices][i]}</small></div>`).join('')}</div></section>
    ${line(t.model, state.model || t.noModel)}${line(t.daily, state.quota)}
    <h2>${t.applications}</h2>${accessRows(true) || empty(t.noApplications)}
    <h2>${t.gateway} · ${esc(state.version)}</h2><small>${esc(state.publicUrl || t.noAddress)}</small>
    <div class="tools">${button(t.diagnostics, 'diagnostics')}${button(t.ping, 'ping')}</div>`
}

function access() {
  return `<details><summary>${t.allow}</summary>${form('allow', field('id', t.moodleId) + `<label>${t.name}<input name="name"></label>`, t.add)}</details>
    <h2>${t.accounts}</h2><input placeholder="${t.placeholder}" type="search" aria-label="${t.search}">
    <section id="devices">${accessRows(false) || empty(t.noDevices)}</section>
    <h2>${t.permissions}</h2>${state.allow.map((a) => `<div class="row line"><div>${esc(a.name)} · ${esc(a.moodleId)}</div>${button(t.remove, 'disallow', { id: String(a.moodleId) }, 'danger', t.removePrompt + a.moodleId + '?')}</div>`).join('') || empty(t.empty)}`
}

const modelPicker = (items, current, name) =>
  `<label>${name === 'model' ? t.pickModelLabel : t.currentModel}<select required name="${name}">${items.map(id =>
    `<option value="${esc(id)}" ${id === current ? 'selected' : ''}>${esc(id)}</option>`).join('')}</select></label>`

function models() {
  const connection = field('base', t.baseUrl, state.providerBase, 'url')
    .replace('<input', '<input placeholder="https://api.openai.com/v1" autocapitalize="none"') +
    field('key', t.apiKey, '', 'password')
  return (
    `<h2>${t.routers}</h2><article><b>${t.openai}</b><small>${esc(state.providerBase || t.localBackend)}</small>
    <details ${state.providerBase ? '' : 'open'}><summary>${t.configure}</summary>
    <section id="provider">${form('previewProvider', connection, t.loadModels)}</section></details></article>` +
    '<section id="active-model">' + form('model', modelPicker([...new Set([state.model, ...state.models].filter(Boolean))], state.model, 'value'), t.apply) +
    `<div class="tools">${button(t.refreshModels, 'models')}${button(t.testModel, 'test')}</div></section><h2>${t.limits}</h2><small>${t.limitsHint}</small>` +
    form('quota', field('value', t.requestsPerDevice, state.quota, 'number'), t.saveQuota) +
    form(
      'dumpQuota',
      field('value', t.dumpsPerDevice, state.dumpQuota, 'number'),
      t.saveDumps,
    )
  )
}

async function journal() {
  const { dumps } = await request('dumps')
  return `<div class="tools">${button(t.serverLog, 'log')}${button(t.exportAll, 'export')}</div><h2>${t.dumps}</h2>
    ${dumps.map((d) => `<div class="row line"><div>${esc(d.type)} · ${esc(d.moodleId)}<br><time>${clock(d.at)}</time></div>${button(t.open, 'dump', { id: d.id })}</div>`).join('') || empty(t.noDumps)}
    <h2>${t.events}</h2>${
      state.log
        .slice()
        .reverse()
        .map(
          (e) =>
            `<article>${esc(typeof e === 'string' ? e : e.text || e.msg || JSON.stringify(e))}<br><time>${e.at ? clock(e.at) : ''}</time></article>`,
        )
        .join('') || empty(t.noEvents)
    }`
}

async function system() {
  const { services, config, interval, owner } = await request('system')
  const labels = {
    MSE_BOT_TOKEN: t.botToken,
    MSE_API_ID: t.apiId,
    MSE_API_HASH: t.apiHash,
    MSE_TAILSCALE_KEY: t.tailscaleKey,
  }
  return `<small>${t.owner} · ${esc(owner)}</small>
    ${Object.entries(services)
      .map(
        ([
          id,
          s,
        ]) => `<article><div class="row"><b>${esc(id)}</b><small class="${s === 'active' ? 'good' : ''}">${esc(s)}</small></div>
    <div class="tools">${['start', 'restart', 'stop'].map((value, i) => button([t.start, t.restart, t.stop][i], 'service', { id, value }, i === 2 ? 'danger' : '', i ? t.servicePrompt : '')).join('')}</div></article>`,
      )
      .join('')}
    <h2>${t.tunnel}</h2><div class="tools">${Object.entries({
      '': t.status,
      doctor: t.check,
      up: t.login,
      funnel: t.funnel,
      serve: t.serve,
      'funnel-reset': t.reset,
      off: t.off,
    })
      .map(([value, label]) =>
        button(
          label,
          'tunnel',
          { value },
          '',
          value && value !== 'doctor'
            ? t.tunnelPrompt
            : '',
        ),
      )
      .join('')}</div>
    <h2>${t.notifications}</h2>${form('config', field('value', t.interval, interval, 'number'), t.save, 'MSE_REQUEST_NOTIFY_EVERY')}
    <h2>${t.settings}</h2><small>${t.settingsHint}</small>
    ${Object.entries(labels)
      .map(
        ([id, title]) =>
          `<details><summary>${title} · ${config[id] ? t.configured : t.unset}</summary>${form('config', field('value', t.newValue, '', 'password'), t.replace, id)}</details>`,
      )
      .join('')}
    <h2>${t.update}</h2>${button(t.updateMse, 'update', {}, 'danger', t.updatePrompt)}`
}

async function render(force = true) {
  if (page !== 4 && (force || !state || state.gatewayOffline || Date.now() - stateAt > 15000)) {
    state = await request('state')
    stateAt = Date.now()
    if (state.gatewayOffline) page = 4
  }
  const content = await [overview, access, models, journal, system][page]()
  const notice = state?.gatewayOffline ? `<p class="error">${t.offline}</p>` : ''
  main.innerHTML = `<h1>${pages[page][0]}</h1>${notice}<section id="output"></section>${content}`
  nav.hidden = false
  nav.innerHTML = pages
    .map(
      ([title, path], i) =>
        `<button data-page="${i}" aria-current="${page === i}"><svg viewBox="0 0 24 24"><path d="${path}"/></svg>${title}</button>`,
    )
    .join('')
}

async function run(fn) {
  if (busy) return
  busy = true
  statusLine.className = ''
  statusLine.textContent = t.loading
  document.querySelectorAll('button').forEach((b) => (b.disabled = true))
  try {
    statusLine.textContent = (await fn()) || t.updated + new Date().toLocaleTimeString('en')
  } catch (e) {
    if (e.message === t.denied || e.message === t.telegramOnly) {
      main.replaceChildren()
      nav.hidden = true
      state = null
    }
    statusLine.className = 'error'
    statusLine.textContent =
      e.message || t.unavailable
  } finally {
    busy = false
    document.querySelectorAll('button').forEach((b) => (b.disabled = false))
  }
}

async function act(action, args) {
  if (action === 'cancelProvider') {
    await render(false)
    return
  }
  if (action === 'export') {
    const items = []
    for (const { id } of (await request('dumps')).dumps) items.push((await request('dump', { id })).dump)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify({ items, log: await request('log') })], { type: 'application/json' }),
    )
    a.download = 'mse.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    return t.exported
  }
  const data = await request(action, args)
  if (action === 'previewProvider') {
    document.querySelector('#active-model').hidden = true
    document.querySelector('#provider').innerHTML = line(t.baseUrl, data.base) +
      form('applyProvider', `<input type="hidden" name="ticket" value="${esc(data.ticket)}">` +
        modelPicker(data.models, state.model, 'model'), t.useRouter) +
      button(t.cancel, 'cancelProvider')
    return t.pickModel
  }
  if (['log', 'dump', 'diagnostics', 'ping', 'test', 'tunnel'].includes(action)) {
    const out = document.querySelector('#output')
    out.innerHTML = data.checks
      ? data.checks.map((c) => line(c.name, c.detail)).join('') +
        `<details><summary>${t.details}</summary>` +
        json(data) +
        '</details>'
      : action === 'log'
        ? `<pre>${esc(data.log || t.emptyLog)}</pre>`
        : json(data.dump || data)
    window.scrollTo(0, 0)
    return data.ok === false ? t.failed : t.complete
  }
  stateAt = 0
  if (data.queued) return t.queued
  await render()
  return data.ok === false ? t.refreshError : t.saved
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button')
  if (!b || busy) return
  if (b.id === 'refresh') return run(connect)
  if (b.dataset.page)
    return run(async () => {
      const previous = page
      page = Number(b.dataset.page)
      try {
        await render(false)
      } catch (error) {
        page = previous
        throw error
      }
      window.scrollTo(0, 0)
    })
  if (!b.dataset.action) return
  if (b.dataset.warning) {
    dialog.querySelector('p').textContent = b.dataset.warning
    dialog.returnValue = ''
    dialog.showModal()
    await new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }))
    if (dialog.returnValue !== 'yes') return
  }
  run(() => act(b.dataset.action, JSON.parse(b.dataset.args)))
})
main.addEventListener('submit', (e) => {
  e.preventDefault()
  const f = e.target
  const args = Object.fromEntries(new FormData(f))
  if (f.dataset.action === 'previewProvider') f.elements.key.value = ''
  if (f.dataset.id) args.id = f.dataset.id
  run(() => act(f.dataset.action, args))
})
main.addEventListener('input', (e) => {
  if (e.target.type === 'search')
    document.querySelectorAll('#devices article').forEach((a) => {
      a.hidden = !a.textContent.toLowerCase().includes(e.target.value.toLowerCase())
    })
})

async function connect() {
  if (!tg?.initData) throw Error(t.telegramOnly)
  if (!sessionToken) {
    const session = await post('session', { initData: tg.initData })
    sessionToken = session.token
    setTimeout(() => {
      if (sessionToken === session.token) {
        sessionToken = state = null
        live?.close()
        main.replaceChildren()
        nav.hidden = true
        statusLine.textContent = t.denied
      }
    }, 900000)
  }
  await render()
  subscribe()
}
document.title = t.title
document.querySelectorAll('[data-text]').forEach(el => {el.textContent = t[el.dataset.text]})
tg?.ready()
tg?.expand()
run(connect)
