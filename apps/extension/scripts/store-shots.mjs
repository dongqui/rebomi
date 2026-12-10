/**
 * 스토어 스크린샷(1280×800)을 찍는다 (Issue #202).
 *
 *   pnpm --filter @rebomi/extension store:shots
 *
 * `src/store-shots` 의 화면을 Vite 로 띄우고 헤드리스 Chrome 으로 찍어 `store/screenshots/` 에
 * 둔다. Chrome 을 찾지 못하면 `CHROME_PATH` 로 알려 준다.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const outDir = join(root, 'store', 'screenshots')

const SHOTS = [
  ['01-saved-ko', 'state=saved&lang=ko&theme=light'],
  ['02-duplicate-ko', 'state=duplicate&lang=ko&theme=light'],
  ['03-signin-ko', 'state=signin&lang=ko&theme=light'],
  ['04-saved-dark-ko', 'state=saved&lang=ko&theme=dark'],
  ['05-saved-en', 'state=saved&lang=en&theme=light'],
]

const chrome = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path))

if (!chrome) {
  console.error('Chrome 을 찾지 못했습니다. CHROME_PATH 에 실행 파일 경로를 넣으세요.')
  process.exit(1)
}

function run(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'ignore' })
    const timer = setTimeout(() => child.kill(), 60_000)
    child.on('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

const server = await createServer({
  root: join(root, 'src', 'store-shots'),
  configFile: false,
  plugins: [react()],
  logLevel: 'error',
  server: { port: 0, host: '127.0.0.1' },
})
await server.listen()
const { port } = server.httpServer.address()
const profile = mkdtempSync(join(tmpdir(), 'rebomi-shots-'))
mkdirSync(outDir, { recursive: true })

let failed = false
try {
  for (const [name, query] of SHOTS) {
    const file = join(outDir, `${name}.png`)
    rmSync(file, { force: true })
    // 기다리는 동안에도 위의 서버가 답해야 하므로 동기 실행을 쓰지 않는다.
    await run(chrome, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--window-size=1280,800',
      '--virtual-time-budget=4000',
      `--user-data-dir=${profile}`,
      `--screenshot=${file}`,
      `http://127.0.0.1:${port}/?${query}`,
    ])
    if (existsSync(file)) console.log(`${name}.png`)
    else {
      failed = true
      console.error(`찍지 못했습니다: ${name}`)
    }
  }
} finally {
  await server.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
}
process.exit(failed ? 1 : 0)
