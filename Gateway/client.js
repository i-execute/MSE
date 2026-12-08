'use strict';
/**
 * MSE Gateway Client
 * Node.js client library for interacting with MSE Gateway and upstream OpenAI-compatible endpoints.
 */

const http = require('http');
const https = require('https');
const { URL } = require('url');

class GatewayClient {
  /**
   * @param {Object} options
   * @param {string} options.baseUrl - Gateway base URL (e.g. http://127.0.0.1:34851)
   * @param {string} [options.key] - Device key (mse_...)
   * @param {string} [options.adminToken] - Admin token for administrative actions
   * @param {number} [options.timeoutMs=30000] - Request timeout
   */
  constructor(options) {
    this.baseUrl = (options.baseUrl || 'http://127.0.0.1:34851').replace(/\/+$/, '');
    this.key = options.key || '';
    this.adminToken = options.adminToken || '';
    this.timeoutMs = options.timeoutMs || 30000;
  }

  async _request(method, path, body, headers = {}) {
    const targetUrl = new URL(path, this.baseUrl);
    const isHttps = targetUrl.protocol === 'https:';
    const transport = isHttps ? https : http;

    const reqHeaders = {
      'content-type': 'application/json',
      ...headers
    };

    if (this.key && !reqHeaders['authorization']) {
      reqHeaders['authorization'] = `Bearer ${this.key}`;
    }

    const payload = body ? JSON.stringify(body) : null;
    if (payload) {
      reqHeaders['content-length'] = Buffer.byteLength(payload);
    }

    return new Promise((resolve, reject) => {
      const req = transport.request(targetUrl, {
        method,
        headers: reqHeaders,
        timeout: this.timeoutMs
      }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = data ? JSON.parse(data) : {};
          } catch (e) {
            parsed = { raw: data };
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ status: res.statusCode, data: parsed, headers: res.headers });
          } else {
            const err = new Error((parsed && parsed.error && parsed.error.message) || `HTTP ${res.statusCode}: ${data}`);
            err.status = res.statusCode;
            err.data = parsed;
            reject(err);
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`Request timed out after ${this.timeoutMs}ms`));
      });

      req.on('error', reject);

      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  }

  /**
   * Check gateway health and advertised models.
   */
  async getHealth() {
    const res = await this._request('GET', '/health');
    return res.data;
  }

  /**
   * Register a new device with the gateway.
   * @param {Object} details
   * @param {string} details.key - Client-generated secret key (mse_...)
   * @param {string} [details.moodleId] - Claimed student ID
   * @param {string} [details.deviceLabel] - Friendly device name
   */
  async register(details) {
    const res = await this._request('POST', '/mse/v1/register', details);
    return res.data;
  }

  /**
   * Send a chat completion request.
   * @param {Object} payload - Standard OpenAI chat completion parameters
   */
  async chat(payload) {
    const res = await this._request('POST', '/v1/chat/completions', payload);
    return res.data;
  }

  /**
   * Execute an agent-based quiz question solver.
   * @param {Object} questionPayload
   */
  async solveQuestion(questionPayload) {
    const res = await this._request('POST', '/mse/v1/agent', questionPayload);
    return res.data;
  }

  /* ------------------- Admin API ------------------- */

  _adminHeaders() {
    if (!this.adminToken) {
      throw new Error('Admin token is required for this operation');
    }
    return { 'authorization': `Bearer ${this.adminToken}` };
  }

  async getAdminState() {
    const res = await this._request('GET', '/admin/state', null, this._adminHeaders());
    return res.data;
  }

  async allowMoodleId(moodleId) {
    const res = await this._request('POST', '/admin/allow', { moodleId: String(moodleId) }, this._adminHeaders());
    return res.data;
  }

  async revokeMoodleId(moodleId) {
    const res = await this._request('POST', '/admin/revoke', { moodleId: String(moodleId) }, this._adminHeaders());
    return res.data;
  }

  async setDailyQuota(quota) {
    const res = await this._request('POST', '/admin/quota', { dailyQuota: Number(quota) }, this._adminHeaders());
    return res.data;
  }
}

module.exports = { GatewayClient };
