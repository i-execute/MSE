'use strict'

const tg = window.Telegram?.WebApp
const main = document.querySelector('main')
const nav = document.querySelector('nav')
const statusLine = document.querySelector('#status')
const dialog = document.querySelector('dialog')
const pages = [
  ['Обзор', 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
  [
    'Доступ',
    'M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 3 0 7M18 14q4 1 4 7',
  ],
  ['Модели', 'M3 7l9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5'],
  ['Журнал', 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3'],
  ['Система', 'M3 6h9m4 0h5M3 12h3m4 0h11M3 18h11m4 0h3M12 4h4v4h-4zM6 10h4v4H6zM14 16h4v4h-4z'],
]
let gateway,
  state,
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
const names = { active: 'Активен', pending: 'Ожидает', revoked: 'Отозван' }
const format = (value) => new Intl.NumberFormat('ru').format(value)
const clock = (value) => new Date(value).toLocaleString('ru', { dateStyle: 'short', timeStyle: 'short' })

async function request(action, args = {}) {
  const response = await fetch(gateway + '/miniapp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    body: JSON.stringify({ action, args, auth: tg.initData }),
    signal: AbortSignal.timeout(135000),
  })
  const data = await response.json()
  if (response.status === 403) {
    main.replaceChildren()
    nav.hidden = true
    state = null
  }
  if (!response.ok) throw Error(data.error || 'Сервис недоступен')
  return data
}

function accessRows(pendingOnly) {
  return state.devices
    .flatMap((d) =>
      (d.accounts?.length ? d.accounts : [d]).map((a) => {
        const status = a.status || d.status
        if (pendingOnly && status !== 'pending') return ''
        const args = { device: d.deviceId, id: String(a.moodleId || '') }
        return `<article><div class="row"><b>${esc(a.name || d.name || d.deviceName || 'Устройство')}</b><small>${esc(names[status] || status)}</small></div>
      <small>Moodle ${esc(args.id)} · ${esc(d.deviceName || d.deviceId)}</small>
      <small>${esc(a.site || d.site)} · Запросов сегодня ${esc(d.quotaUsed)} / ${esc(state.quota)}</small>
      <div class="tools">
      ${status !== 'active' ? button('Разрешить', 'approve', args, 'primary') : ''}
      ${status !== 'revoked' ? button('Отозвать', 'revoke', args, 'danger', 'Отозвать доступ к аккаунту ' + args.id + '?') : ''}
      ${a !== d ? button('Отвязать', 'disassociate', args, '', 'Отвязать аккаунт ' + args.id + ' от устройства?') : ''}</div></article>`
      }),
    )
    .join('')
}

function overview() {
  const stats = ['active', 'pending', 'revoked'].map(
    (s) => state.devices.filter((d) => d.status === s).length,
  )
  const total = state.devices.reduce((n, d) => n + d.requests, 0)
  return `<section class="hero"><small>Запросы всех устройств</small><strong>${format(total)}</strong>
    <div class="meter">${stats.map((n) => `<i style="flex:${n};visibility:${n ? 'visible' : 'hidden'}"></i>`).join('')}</div>
    <div class="row">${stats.map((n, i) => `<div><b>${n}</b><small>${['Активные', 'Ожидают', 'Отозваны'][i]}</small></div>`).join('')}</div></section>
    ${line('Модель', state.model || 'Не выбрана')}${line('Лимит в сутки', state.quota)}
    <h2>Заявки</h2>${accessRows(true) || empty('Нет новых заявок')}
    <h2>Шлюз · ${esc(state.version)}</h2><small>${esc(state.publicUrl || 'Адрес не задан')}</small>
    <div class="tools">${button('Диагностика', 'diagnostics')}${button('Пинг', 'ping')}</div>`
}

function access() {
  return `<details><summary>Разрешить по Moodle ID</summary>${form('allow', field('id', 'Moodle ID') + '<label>Имя<input name="name"></label>', 'Добавить')}</details>
    <h2>Устройства и аккаунты</h2><input placeholder="Поиск по имени, устройству или ID" type="search" aria-label="Поиск">
    <section id="devices">${accessRows(false) || empty('Нет устройств')}</section>
    <h2>Список разрешений</h2>${state.allow.map((a) => `<div class="row line"><div>${esc(a.name)} · ${esc(a.moodleId)}</div>${button('Удалить', 'disallow', { id: String(a.moodleId) }, 'danger', 'Удалить разрешение ' + a.moodleId + '?')}</div>`).join('') || empty('Список пуст')}`
}

function models() {
  return (
    form(
      'model',
      field('value', 'Текущая модель', state.model).replace('<input', '<input list="models"') +
        `<datalist id="models">${state.models.map((m) => `<option value="${esc(m)}"></option>`).join('')}</datalist>`,
      'Применить',
    ) +
    `<div class="tools">${button('Обновить список', 'models')}${button('Тест модели', 'test')}</div><h2>Суточные лимиты</h2><small>При нуле запросы блокируются, а дампы сохраняются без ограничений.</small>` +
    form('quota', field('value', 'Запросы на устройство', state.quota, 'number'), 'Сохранить лимит') +
    form(
      'dumpQuota',
      field('value', 'Дампы на устройство', state.dumpQuota, 'number'),
      'Сохранить лимит дампов',
    )
  )
}

async function journal() {
  const { dumps } = await request('dumps')
  return `<div class="tools">${button('Серверный лог', 'log')}${button('Экспорт всего', 'export')}</div><h2>Дампы</h2>
    ${dumps.map((d) => `<div class="row line"><div>${esc(d.type)} · ${esc(d.moodleId)}<br><time>${clock(d.at)}</time></div>${button('Открыть', 'dump', { id: d.id })}</div>`).join('') || empty('Дампов нет')}
    <h2>События</h2>${
      state.log
        .slice()
        .reverse()
        .map(
          (e) =>
            `<article>${esc(typeof e === 'string' ? e : e.text || e.msg || JSON.stringify(e))}<br><time>${e.at ? clock(e.at) : ''}</time></article>`,
        )
        .join('') || empty('Событий нет')
    }`
}

async function system() {
  const { services, config, interval, owner } = await request('system')
  const labels = {
    MSE_BOT_TOKEN: 'Токен бота',
    MSE_API_ID: 'API ID',
    MSE_API_HASH: 'API hash',
    MSE_TAILSCALE_KEY: 'Ключ Tailscale',
  }
  return `<small>Владелец Telegram · ${esc(owner)}</small>
    ${Object.entries(services)
      .map(
        ([
          id,
          s,
        ]) => `<article><div class="row"><b>${esc(id)}</b><small class="${s === 'active' ? 'good' : ''}">${esc(s)}</small></div>
    <div class="tools">${['start', 'restart', 'stop'].map((value, i) => button(['Запуск', 'Перезапуск', 'Стоп'][i], 'service', { id, value }, i === 2 ? 'danger' : '', i ? 'Связь с панелью прервётся. После остановки потребуется запуск через mse. Продолжить?' : '')).join('')}</div></article>`,
      )
      .join('')}
    <h2>Туннель</h2><div class="tools">${Object.entries({
      '': 'Статус',
      doctor: 'Проверить',
      up: 'Войти',
      funnel: 'Funnel',
      serve: 'Serve',
      cloudflared: 'Cloudflare',
      'cloudflared-off': 'Стоп Cloudflare',
      'funnel-reset': 'Сброс Funnel',
      off: 'Выключить',
    })
      .map(([value, label]) =>
        button(
          label,
          'tunnel',
          { value },
          '',
          value && value !== 'doctor'
            ? 'Связь может прерваться. После смены адреса обновите панель через минуту. Продолжить?'
            : '',
        ),
      )
      .join('')}</div>
    <h2>Уведомления</h2>${form('config', field('value', 'Интервал в запросах, 0 отключает', interval, 'number'), 'Сохранить', 'MSE_REQUEST_NOTIFY_EVERY')}
    <h2>Настройки</h2><small>Изменения ключей вступят в силу после перезапуска службы. ID владельца и Serverless меняются через mse miniapp.</small>
    ${Object.entries(labels)
      .map(
        ([id, title]) =>
          `<details><summary>${title} · ${config[id] ? 'задан' : 'пусто'}</summary>${form('config', field('value', 'Новое значение', '', 'password'), 'Заменить', id)}</details>`,
      )
      .join('')}
    <h2>Обновление</h2>${button('Обновить MSE', 'update', {}, 'danger', 'Запустить установщик и перезапустить службы?')}`
}

async function render() {
  try {
    state = await request('state')
  } catch (error) {
    if (page !== 4) throw error
  }
  const content = await [overview, access, models, journal, system][page]()
  main.innerHTML = `<h1>${pages[page][0]}</h1><section id="output"></section>${content}`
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
  statusLine.textContent = 'Загрузка…'
  document.querySelectorAll('button').forEach((b) => (b.disabled = true))
  try {
    statusLine.textContent = (await fn()) || 'Обновлено в ' + new Date().toLocaleTimeString('ru')
  } catch (e) {
    statusLine.className = 'error'
    statusLine.textContent =
      e.message === 'Failed to fetch' ? 'Нет связи с MSE. Проверьте шлюз и бота.' : e.message
  } finally {
    busy = false
    document.querySelectorAll('button').forEach((b) => (b.disabled = false))
  }
}

async function act(action, args) {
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
    return 'Экспорт подготовлен'
  }
  const data = await request(action, args)
  if (['log', 'dump', 'diagnostics', 'ping', 'test', 'tunnel'].includes(action)) {
    const out = document.querySelector('#output')
    out.innerHTML = data.checks
      ? data.checks.map((c) => line(c.name, c.detail)).join('') +
        '<details><summary>Подробности</summary>' +
        json(data) +
        '</details>'
      : action === 'log'
        ? `<pre>${esc(data.log || 'Лог пуст')}</pre>`
        : json(data.dump || data)
    window.scrollTo(0, 0)
    return data.ok === false ? 'Проверка не пройдена' : 'Результат получен'
  }
  if (data.queued) return 'Команда отправлена. Обновите статус через несколько секунд.'
  await render()
  return data.ok === false ? 'Не удалось обновить список' : 'Сохранено'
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
        await render()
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
  if (!tg?.initData || !tg.Serverless) throw Error('Откройте панель через бота в Telegram')
  const response = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Serverless не отвечает')), 15000)
    tg.Serverless.call('mseAccess', {}, (err, res) => {
      clearTimeout(timer)
      if (err) reject(Error('Ошибка Telegram Serverless'))
      else resolve(res)
    })
  })
  if (!response?.gateway) {
    main.replaceChildren()
    nav.hidden = true
    gateway = null
    throw Error('Нет доступа к панели')
  }
  gateway = response.gateway
  await render()
}
tg?.ready()
tg?.expand()
run(connect)
