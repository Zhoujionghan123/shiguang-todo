const config = require('../config')

const TOKEN_KEY = 'shiguang.token'
// Set by an explicit sign-out so the next launch does not silently sign the same WeChat back in.
const PAUSE_KEY = 'shiguang.wechatAutoLoginPaused'
const PUBLIC_PATHS = ['/auth/login', '/auth/register', '/auth/wechat']
let expiredListener = () => {}

class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

const token = () => wx.getStorageSync(TOKEN_KEY) || ''
function setToken(value) {
  if (value) wx.setStorageSync(TOKEN_KEY, value)
  else wx.removeStorageSync(TOKEN_KEY)
}

function apiBase() {
  const base = String(config.API_BASE || '').replace(/\/+$/, '')
  if (!/^https:\/\/[^/\s?#]+$/i.test(base) || /example\.com$/i.test(base)) {
    throw new ApiError('请先在 miniprogram/config.js 中填写服务器 HTTPS 地址', 0)
  }
  return base
}

function request(path, { method = 'GET', data } = {}) {
  return new Promise((resolve, reject) => {
    let url
    try { url = `${apiBase()}/api${path}` } catch (error) { reject(error); return }
    const header = { 'X-Shiguang-Auth': 'token' }
    const current = token()
    if (current) header.Authorization = `Bearer ${current}`
    let actual = method
    if (method !== 'GET') {
      header['content-type'] = 'application/json'
      if (method !== 'POST') { header['X-HTTP-Method-Override'] = method; actual = 'POST' }
    }
    wx.request({
      url, method: actual, header, timeout: 15000, dataType: 'json',
      data: method === 'GET' ? undefined : (data || {}),
      success(res) {
        const body = res.data && typeof res.data === 'object' ? res.data : {}
        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (typeof body.token === 'string') { setToken(body.token); delete body.token }
          resolve(body)
          return
        }
        const isPublic = method === 'POST' && PUBLIC_PATHS.includes(path)
        // Parallel requests can all fail with 401; only the first one for this token signs out.
        if (res.statusCode === 401 && !isPublic && current && token() === current) {
          setToken('')
          expiredListener()
        }
        reject(new ApiError(body.message || `请求失败（${res.statusCode}）`, res.statusCode))
      },
      fail() { reject(new ApiError('无法连接服务器，请检查网络，并确认已在小程序后台配置 request 合法域名', 0)) },
    })
  })
}

function wechatCode() {
  return new Promise((resolve, reject) => wx.login({
    success: res => (res.code ? resolve(res.code) : reject(new ApiError('微信登录失败，请重试', 0))),
    fail: () => reject(new ApiError('微信登录失败，请重试', 0)),
  }))
}

async function logout() {
  wx.setStorageSync(PAUSE_KEY, true)
  try { await request('/auth/logout', { method: 'POST' }) } finally { setToken('') }
}

const autoLoginPaused = () => Boolean(wx.getStorageSync(PAUSE_KEY))
const resumeAutoLogin = () => wx.removeStorageSync(PAUSE_KEY)

const onExpired = listener => { expiredListener = listener }

module.exports = { ApiError, request, token, setToken, wechatCode, logout, onExpired, autoLoginPaused, resumeAutoLogin }
