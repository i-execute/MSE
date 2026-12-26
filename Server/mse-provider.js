'use strict'

const dns = require('node:dns')
const { readPrivate, replacePrivate } = require('./private-files')
const https = require('node:https')
const net = require('node:net')
const crypto = require('node:crypto')

const excluded = new net.BlockList()
for (const subnet of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/3']) {
  const [addr, bits] = subnet.split('/')
  excluded.addSubnet(addr, Number(bits))
}
const global6 = new net.BlockList()
global6.addSubnet('2000::', 3, 'ipv6')

function lookup(host, options, done) {
  dns.lookup(host, { all: true }, (err, rows) => {
    if (err) return done(err)
    const addresses = rows.filter(({ address, family }) =>
      family === 4 ? !excluded.check(address) : global6.check(address, 'ipv6'))
    if (!addresses.length) return done(Error('Private provider address'))
    if (options.all) return done(null, addresses)
    done(null, addresses[0].address, addresses[0].family)
  })
}

function normalize(base) {
  const url = new URL(base)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !url.hostname.includes('.') || net.isIP(url.hostname) || url.hostname.startsWith('[')) {
    throw Error('Invalid provider URL')
  }
  return url.origin + (url.pathname.replace(/\/+$/, '') || '/v1')
}

function discover(base, key) {
  return new Promise((resolve, reject) => {
    const req = https.get(base + '/models', {
      lookup, signal: AbortSignal.timeout(8000), headers: { authorization: 'Bearer ' + key },
    }, res => {
      res.on('error', reject)
      if (res.statusCode !== 200) {
        res.destroy()
        return reject(Error('Provider rejected request'))
      }
      let raw = ''
      res.setEncoding('utf8')
      res.on('data', chunk => {
        raw += chunk
        if (raw.length > 4194304) res.destroy(Error('Model list too large'))
      })
      res.on('end', () => {
        try {
          const ids = JSON.parse(raw).data.map(row => row?.id)
          const models = [...new Set(ids.filter(id => typeof id === 'string' && /^[a-zA-Z0-9_.:/@+-]{1,180}$/.test(id)))]
          if (!models.length) throw Error('No models')
          resolve(models)
        } catch (error) { reject(error) }
      })
    })
    req.on('error', reject)
  })
}

class Provider {
  constructor(file) {
    this.file = file
    this.active = null
    try {
      const saved = JSON.parse(readPrivate(file, 64 * 1024))
      if (!saved || typeof saved.base !== 'string' || typeof saved.key !== 'string' ||
          !/^[!-~]{1,2048}$/.test(saved.key) || typeof saved.model !== 'string' ||
          !/^[a-zA-Z0-9_.:/@+-]{1,180}$/.test(saved.model)) throw Error()
      this.active = { base: normalize(saved.base), key: saved.key, model: saved.model }
    } catch (error) {
      if (error.code !== 'ENOENT') throw Error('Stored provider configuration is unreadable or invalid')
    }
  }

  models() {
    return discover(this.active.base, this.active.key)
  }

  async preview({ base, key }) {
    base = normalize(base)
    if (typeof key !== 'string' || !/^[!-~]{1,2048}$/.test(key)) throw Error('Invalid key')
    const models = await discover(base, key)
    const ticket = crypto.randomUUID()
    clearTimeout(this.timer)
    this.pending = { base, key, models, ticket }
    this.timer = setTimeout(() => { this.pending = null }, 180000).unref()
    return { base, models, ticket }
  }

  apply({ ticket, model }) {
    const draft = this.pending
    if (!draft || draft.ticket !== ticket || !draft.models.includes(model)) throw Error('Invalid selection')
    const config = { base: draft.base, key: draft.key, model }
    this.persist(config)
    this.pending = null
    clearTimeout(this.timer)
    return draft.models
  }

  persist(config) {
    replacePrivate(this.file, JSON.stringify(config))
    this.active = config
  }

  url(path) {
    return new URL(this.active.base + path.replace(/^\/v1(?=\/)/, ''))
  }
}

module.exports = { Provider, lookup }
