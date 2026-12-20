import { chromium, expect } from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, cp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { startServer } from '../server/index.js'
import { createDatabasePool } from '../server/db.js'

const temp = await mkdtemp(path.join(tmpdir(), 'shiguang-extension-'))
const ext = path.join(temp, 'extension')
const email = randomUUID() + '@example.com'
const password = randomUUID()
const server = await startServer({port:0})
const origin = 'http://127.0.0.1:' + server.server.address().port
let browser
try {
  await cp('chrome-extension', ext, { recursive: true })
  const manifest = JSON.parse(await readFile(path.join(ext, 'manifest.json'), 'utf8'))
  const id = createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32)
    .replace(/./g, c => String.fromCharCode(97 + parseInt(c,16)))
  // Grant only the isolated loopback fixture in this temporary test copy.
  manifest.host_permissions = ['http://127.0.0.1/*']
  manifest.optional_host_permissions = manifest.optional_host_permissions.filter(x => !x.includes('127.0.0.1'))
  await writeFile(path.join(ext, 'manifest.json'), JSON.stringify(manifest))
  const registered = await fetch(origin + '/api/auth/register', { method:'POST', headers:{ 'Content-Type':'application/json', Origin:origin }, body: JSON.stringify({ email,password,name:'小光' }) })
  expect(registered.status).toBe(201)
  browser = await chromium.launchPersistentContext(path.join(temp,'profile'), {
    executablePath:process.env.CHROME_BIN || undefined, channel:'chromium', headless:true,
    args:['--disable-extensions-except=' + ext, '--load-extension=' + ext],
  })
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  const popup = 'chrome-extension://' + id + '/popup.html'
  await page.goto(popup)
  await page.locator('#server').fill(origin)
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.locator('#login button').click()
  await expect(page.locator('#workspace')).toBeVisible()
  for (const title of ['确认本周会议日程','整理产品设计反馈']) {
    await page.locator('#title').fill(title)
    await page.locator('#title').press('Enter')
    await expect(page.getByText(title,{exact:true})).toBeVisible()
  }
  await page.reload()
  await expect(page.locator('.task')).toHaveCount(2)
  await mkdir('.test-artifacts',{recursive:true})
  await page.locator('body').screenshot({path:'.test-artifacts/chrome-popup.png'})
  await page.locator('.task').first().click()
  await expect(page.locator('.task')).toHaveCount(1)
  await page.locator('#undo').click()
  await expect(page.locator('.task')).toHaveCount(2)
  await page.locator('.task').first().click()
  await expect(page.locator('.task')).toHaveCount(1)
  const source = await browser.newPage()
  await source.goto(origin + '/?private=secret#section')
  await source.bringToFront()
  await page.evaluate(() => document.getElementById('clip').click())
  await expect(page.locator('#url')).toHaveText(origin + '/')
  await page.bringToFront()
  await page.locator('#capture .primary').click()
  await expect(page.locator('.task')).toHaveCount(2)
  const notes = await page.evaluate(async () => {
    const { session } = await chrome.storage.session.get('session')
    const result = await fetch(session.origin + '/api/tasks', { headers: {Authorization: 'Bearer ' + session.token} })
    return (await result.json()).tasks[0].notes
  })
  expect(notes).toBe(origin + '/')
  await page.locator('#logout').click()
  await expect(page.locator('#login')).toBeVisible()
  console.log('Chrome extension login, capture, reload, completion and logout passed')
} finally {
  await browser?.close()
  const pool = await createDatabasePool()
  await pool.execute('DELETE FROM users WHERE email=?',[email])
  await pool.end()
  await new Promise(resolve => server.server.close(resolve))
  await server.pool.end()
  await rm(temp,{recursive:true,force:true})
}
