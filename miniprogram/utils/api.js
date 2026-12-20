const config = require('../config')
const offline = require('./offline')
const legal = require('./legal')

const TOKEN_KEY = 'shiguang.token'
const SERVER_KEY = 'shiguang.server'
const PAUSE_KEY = 'shiguang.wechatAutoLoginPaused'
const CONSENT_KEY = 'shiguang.privacyConsent'
const PUBLIC_PATHS = ['/auth/login', '/auth/register', '/auth/wechat']
let expiredListener = () => {}
let resetListener = () => {}
let generation = 0
let connectionAttempt = 0

class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status }
}

const token = () => wx.getStorageSync(TOKEN_KEY) || ''
function writeToken(value) {
  if (!value || value !== token()) offline.clear()
  if (value) wx.setStorageSync(TOKEN_KEY, value)
  else wx.removeStorageSync(TOKEN_KEY)
}
function setToken(value) { generation++; writeToken(value) }

function normalizeServerAddress(value) {
  const address = String(value || '').trim()
  // Mini-program JavaScriptCore does not consistently provide the browser URL API.
  const match = address.match(/^https:\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?\/?$/i)
  if (!match || match[1].split('.').some(label => !label || label.startsWith('-') || label.endsWith('-'))
    || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535))) {
    throw new ApiError('请输入 HTTPS 服务器地址，不含账号、路径、查询或片段', 0)
  }
  const port = match[2] && Number(match[2]) !== 443 ? `:${Number(match[2])}` : ''
  return `https://${match[1].toLowerCase()}${port}`
}

const serverAddress = () => wx.getStorageSync(SERVER_KEY) || String(config.API_BASE || '').trim()
function apiBase() {
  const base = normalizeServerAddress(serverAddress())
  if (/\bexample\.com(?::\d+)?$/i.test(base)) {
    throw new ApiError('请设置服务器 HTTPS 地址（也可在 miniprogram/config.js 中配置）', 0)
  }
  return base
}
const context = () => ({ generation, server: serverAddress() })
const isCurrent = snapshot => Boolean(snapshot && snapshot.generation === generation && snapshot.server === serverAddress())
function assertCurrent(snapshot) {
  if (!isCurrent(snapshot)) throw new ApiError('连接或登录状态已改变，请重试', -1)
}
function resetSession() {
  generation++
  writeToken('')
  wx.setStorageSync(PAUSE_KEY, true)
  resetListener()
}

async function connectServer(value) {
  const address = normalizeServerAddress(value)
  const attempt = ++connectionAttempt
  const snapshot = context()
  await new Promise((resolve, reject) => wx.request({
    url: `${address}/api/health`, method: 'GET', timeout: 15000, dataType: 'json',
    success(res) {
      if (res.statusCode >= 200 && res.statusCode < 300 && res.data && res.data.service === 'shiguang-todo') resolve()
      else reject(new ApiError('该地址不是可用的拾光服务器，原连接未更改', res.statusCode))
    },
    fail() { reject(new ApiError('连接失败，原连接未更改。请检查网络及 request 合法域名', 0)) },
  }))
  assertCurrent(snapshot)
  if (attempt !== connectionAttempt) throw new ApiError('已有新的连接操作，请重试', -1)
  let oldAddress
  try { oldAddress = normalizeServerAddress(serverAddress()) } catch (_) { oldAddress = '' }
  if (oldAddress === address) return { changed: false, address }
  wx.setStorageSync(SERVER_KEY, address)
  resetSession()
  return { changed: true, address }
}

function request(path, { method = 'GET', data, requestId } = {}) {
  const snapshot = context()
  return new Promise((resolve, reject) => {
    let url
    try { url = `${apiBase()}/api${path}` } catch (error) { reject(error); return }
    const header = { 'X-Shiguang-Auth': 'token' }
    if (requestId) header['Idempotency-Key'] = requestId
    const current = token()
    if (current) header.Authorization = `Bearer ${current}`
    let actual = method
    if (method !== 'GET') {
      header['content-type'] = 'application/json'
      if (method !== 'POST') { header['X-HTTP-Method-Override'] = method; actual = 'POST' }
    }
    wx.request({
      url, method: actual, header, timeout: path === '/ai' ? 35000 : 15000, dataType: 'json',
      data: method === 'GET' ? data : (data || {}),
      success(res) {
        try { assertCurrent(snapshot) } catch (error) { reject(error); return }
        const body = res.data && typeof res.data === 'object' ? { ...res.data } : {}
        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (typeof body.token === 'string') { writeToken(body.token); delete body.token }
          resolve(body)
          return
        }
        const isPublic = method === 'POST' && PUBLIC_PATHS.includes(path)
        if (res.statusCode === 401 && !isPublic && current && token() === current) {
          generation++
          writeToken('')
          expiredListener()
        }
        reject(new ApiError(body.message || `请求失败（${res.statusCode}）`, res.statusCode))
      },
      fail() {
        reject(new ApiError(isCurrent(snapshot) ? '无法连接服务器，请检查网络，并确认已在小程序后台配置 request 合法域名' : '连接或登录状态已改变，请重试', isCurrent(snapshot) ? 0 : -1))
      },
    })
  })
}

const consented = () => wx.getStorageSync(CONSENT_KEY) === legal.VERSION
function setConsent(value) {
  if (value) wx.setStorageSync(CONSENT_KEY, legal.VERSION)
  else { offline.clear(); wx.removeStorageSync(CONSENT_KEY) }
}

// The OpenID exchange is personal-data collection, so it never runs before the user agrees.
function wechatCode() {
  if (!consented()) return Promise.reject(new ApiError('请先阅读并同意《用户服务协议》和《隐私政策》', 0))
  const snapshot = context()
  return new Promise((resolve, reject) => wx.login({
    success(res) {
      try { assertCurrent(snapshot) } catch (error) { reject(error); return }
      if (res.code) resolve(res.code)
      else reject(new ApiError('微信登录失败，请重试', 0))
    },
    fail: () => reject(new ApiError('微信登录失败，请重试', 0)),
  }))
}

async function logout() {
  const pending = request('/auth/logout', { method: 'POST' })
  // Invalidate immediately, not when a delayed logout response arrives.
  resetSession()
  try { await pending } catch (error) { if (error.status !== -1) throw error }
}

const autoLoginPaused = () => Boolean(wx.getStorageSync(PAUSE_KEY))
const resumeAutoLogin = () => wx.removeStorageSync(PAUSE_KEY)
const onExpired = listener => { expiredListener = listener }
const onReset = listener => { resetListener = listener }

module.exports = {
  ApiError, request, token, setToken, wechatCode, logout, onExpired, onReset, autoLoginPaused, resumeAutoLogin,
  serverAddress, normalizeServerAddress, connectServer, context, isCurrent, assertCurrent, consented, setConsent,
}
