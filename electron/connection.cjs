function normalizeServerURL(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new TypeError('请输入有效的服务器地址')
  let url
  try { url = new URL(value.trim()) } catch { throw new TypeError('地址必须包含 http:// 或 https://') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError('请填写服务器根地址，不要包含账号、路径、查询参数或片段')
  }
  return url.origin
}

function connectionFailureMessage(error) {
  const reason = String(error?.message || '')
  if (/ERR_CERT_|ERR_BAD_SSL_CLIENT_AUTH_CERT|ERR_SSL_PINNED_KEY/.test(reason)) {
    return '服务器证书不受信任、已过期或与域名不符。请使用受信任 CA 签发的证书，或把自签名根证书导入系统信任存储后重试'
  }
  if (/ERR_SSL_|ERR_SSL_PROTOCOL_ERROR|ERR_TLS_/.test(reason)) {
    return 'HTTPS 握手失败：服务端可能未启用 HTTPS，请确认地址使用的是 http:// 还是 https://'
  }
  if (/redirect/i.test(reason)) return '服务器返回了跳转，请直接填写跳转后的最终地址（通常为 https://）'
  if (/ERR_NAME_NOT_RESOLVED/.test(reason)) return '无法解析服务器域名，请检查地址拼写或 DNS'
  if (/TimeoutError|ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT|abort/i.test(reason) || error?.name === 'TimeoutError') {
    return '连接服务器超时，请检查网络、防火墙和服务端口'
  }
  return '无法连接服务器，请确认服务已启动，并检查地址、端口和防火墙'
}

module.exports = { normalizeServerURL, connectionFailureMessage }
