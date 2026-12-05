const form = document.getElementById('connection-form')
const address = document.getElementById('server-url')
const status = document.getElementById('connection-status')
const button = document.getElementById('connect-button')
const warning = document.getElementById('connection-warning')

function updateWarning() {
  let plaintext = false
  try {
    const url = new URL(address.value.trim())
    plaintext = url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  } catch { /* Incomplete input shows no warning. */ }
  warning.hidden = !plaintext
}

address.addEventListener('input', updateWarning)

window.connectionSettings.get().then(settings => {
  address.value = settings.serverURL
  updateWarning()
  status.textContent = settings.error
  address.focus()
}).catch(error => { status.textContent = error.message })

form.addEventListener('submit', async event => {
  event.preventDefault()
  button.disabled = true
  address.disabled = true
  button.textContent = '正在连接…'
  status.textContent = ''
  try {
    await window.connectionSettings.connect(address.value)
  } catch (error) {
    status.textContent = error.message.replace(/^Error invoking remote method '[^']+': (?:Error|TypeError): /, '')
  } finally {
    button.disabled = false
    address.disabled = false
    button.textContent = '测试并连接'
  }
})
