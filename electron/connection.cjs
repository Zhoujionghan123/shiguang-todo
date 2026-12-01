function normalizeServerURL(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new TypeError('请输入有效的服务器地址')
  let url
  try { url = new URL(value.trim()) } catch { throw new TypeError('地址必须包含 http:// 或 https://') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError('请填写服务器根地址，不要包含账号、路径、查询参数或片段')
  }
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new TypeError('HTTP 仅允许本机地址，远程服务器必须使用 HTTPS')
  }
  return url.origin
}

module.exports = { normalizeServerURL }
