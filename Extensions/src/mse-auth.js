'use strict';
























(function () {
  'use strict';

  var CONFIG = Object.assign({
    apiUrl: '',            
    inviteKey: 'mse.invite',
    deviceKey: 'mse.device',
    tokenKey: 'mse.token',
    sessionTtlMs: 60 * 60 * 1000,
    clockSkewMs: 60 * 1000,
    nonceLen: 16
  }, (typeof __MSE_CONFIG__ === 'object' && __MSE_CONFIG__) || {});

  
  function toHex(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
    return s;
  }
  function utf8(s) { return new TextEncoder().encode(String(s)); }
  function sha256Hex(text) { return crypto.subtle.digest('SHA-256', utf8(text)).then(toHex); }
  function hmacHex(keyBytes, msg) {
    return crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
      .then(function (k) { return crypto.subtle.sign('HMAC', k, utf8(msg)); })
      .then(toHex);
  }
  function randomHex(len) {
    var b = new Uint8Array(len);
    crypto.getRandomValues(b);
    return toHex(b);
  }
  

  function deriveKey(secret, handler) {
    return hmacHex(utf8('MSE-Auth'), String(secret) + '|' + String(handler))
      .then(function (hex) { return utf8(hex); });
  }
  
  function secretFor(deviceKeyHex, handler) {
    return hmacHex(utf8('MSE-Auth'), String(deviceKeyHex) + '|' + String(handler))
      .then(function (hex) { return utf8(hex); });
  }

  
  function checkString(fields) {
    return Object.keys(fields).sort().map(function (k) { return k + '=' + fields[k]; }).join('\n');
  }

  
  function storageGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function storageSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  var MSEAuth = {
    configured: function () { return !!CONFIG.apiUrl; },

    
    acceptInvite: function (invite, reply) {
      

      storageSet(CONFIG.inviteKey, String(invite));
      if (!reply || !reply.id || !reply.secret) return Promise.reject(new Error('invite not confirmed by the gateway'));
      

      return deriveKey(reply.secret, 'device').then(function (key) {
        return hmacHex(utf8('MSE-Auth'), String(reply.secret) + '|device').then(function (deviceKey) {
          storageSet(CONFIG.deviceKey, deviceKey);
          storageSet(CONFIG.deviceKey + '.id', String(reply.id));
          return { id: String(reply.id), key: deviceKey };
        });
      });
    },

    device: function () {
      var key = storageGet(CONFIG.deviceKey);
      var id = storageGet(CONFIG.deviceKey + '.id');
      return key && id ? { id: id, key: key } : null;
    },

    forget: function () {
      [CONFIG.inviteKey, CONFIG.deviceKey, CONFIG.deviceKey + '.id', CONFIG.tokenKey].forEach(function (k) {
        try { localStorage.removeItem(k); } catch (e) {}
      });
    },

    
    sign: function (handler, bodyObj) {
      var dev = MSEAuth.device();
      if (!dev) return Promise.reject(new Error('no device key: enter an invite first'));
      var body = JSON.stringify(bodyObj == null ? {} : bodyObj);
      var fields = {
        mse_id: dev.id,
        nonce: randomHex(CONFIG.nonceLen),
        ts: String(Date.now()),
        input: null
      };
      return sha256Hex(body).then(function (h) {
        fields.input = h;
        var data = checkString(fields);
        return secretFor(dev.key, handler).then(function (secret) { return hmacHex(secret, data); })
          .then(function (sig) {
            return {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-mse-handler': String(handler),
                'x-mse-id': fields.mse_id,
                'x-mse-nonce': fields.nonce,
                'x-mse-ts': fields.ts,
                'x-mse-signature': sig
              },
              body: body
            };
          });
      });
    },

    
    verify: function (req, lookupSecret, seen) {
      var h = req.headers || {};
      var id = h['x-mse-id'], nonce = h['x-mse-nonce'], ts = Number(h['x-mse-ts']), sig = h['x-mse-signature'];
      var handler = h['x-mse-handler'];
      if (!id || !nonce || !ts || !sig || !handler) return Promise.resolve({ ok: false, why: 'missing fields' });
      if (Math.abs(Date.now() - ts) > CONFIG.clockSkewMs) return Promise.resolve({ ok: false, why: 'stale timestamp' });
      if (seen && seen.has(nonce)) return Promise.resolve({ ok: false, why: 'nonce reused' });
      return lookupSecret(id).then(function (secret) {
        if (!secret) return { ok: false, why: 'unknown device' };
        return sha256Hex(String(req.body || '')).then(function (inputHash) {
          var data = checkString({ mse_id: id, nonce: nonce, ts: String(ts), input: inputHash });
          return secretFor(secret, handler).then(function (key) { return hmacHex(key, data); })
            .then(function (expected) {
              if (expected !== sig) return { ok: false, why: 'bad signature' };
              if (seen) seen.add(nonce);
              return { ok: true, id: id };
            });
        });
      });
    },

    
    token: function () {
      try {
        var t = JSON.parse(storageGet(CONFIG.tokenKey) || 'null');
        if (!t || !t.value) return null;
        if (t.expiresAt && Date.now() > t.expiresAt) return null;
        return t;
      } catch (e) { return null; }
    },
    saveToken: function (value, ttlMs) {
      var t = { value: String(value), issuedAt: Date.now(), expiresAt: Date.now() + (ttlMs || CONFIG.sessionTtlMs) };
      storageSet(CONFIG.tokenKey, JSON.stringify(t));
      return t;
    },

    
    status: function () {
      var dev = MSEAuth.device();
      var tok = MSEAuth.token();
      return {
        configured: MSEAuth.configured(),
        apiUrl: CONFIG.apiUrl || null,
        device: dev ? { id: dev.id, keyMasked: dev.key.slice(0, 8) + '…' } : null,
        session: tok ? { alive: true, expiresAt: tok.expiresAt } : { alive: false }
      };
    },

    
    request: function (handler, bodyObj) {
      if (!MSEAuth.configured()) return Promise.reject(new Error('gateway is not configured'));
      var tok = MSEAuth.token();
      if (tok) {
        return fetch(CONFIG.apiUrl.replace(/\/$/, '') + '/' + handler, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok.value },
          body: JSON.stringify(bodyObj || {})
        }).then(function (r) {
          if (r.status === 401) { try { localStorage.removeItem(CONFIG.tokenKey); } catch (e) {} }
          if (r.status === 429) return r.json().then(function (j) { throw Object.assign(new Error('quota'), { quota: j }); });
          return r.json();
        });
      }
      return MSEAuth.sign(handler, bodyObj).then(function (req) {
        return fetch(CONFIG.apiUrl.replace(/\/$/, '') + '/' + handler, req).then(function (r) {
          if (r.status === 429) return r.json().then(function (j) { throw Object.assign(new Error('quota'), { quota: j }); });
          return r.json().then(function (j) {
            if (j && j.session) MSEAuth.saveToken(j.session);
            return j;
          });
        });
      });
    }
  };

  
  (typeof window !== 'undefined' ? window : globalThis).MSEAuth = MSEAuth;
  if (typeof module !== 'undefined' && module.exports) module.exports = { MSEAuth: MSEAuth, checkString: checkString, deriveKey: deriveKey };
})();
