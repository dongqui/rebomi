// Chrome 웹 스토어에 올릴 운영 빌드를 만든다 (Issue #63, docs/workflow/extension-store.md).
//
//   pnpm --filter @rebomi/extension build:store
//
// 루트 `.env` 의 개발용 주소 대신 운영 주소로 빌드하고(`dist-store/`), 개발용 주소가 섞여
// 들어가지 않았는지 확인한 뒤 올릴 zip 을 만든다. 주소는 비밀이 아니다 — 확장에 그대로 들어간다.
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'
import { build } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const outDir = 'dist-store'

const apiBaseUrl = (process.env.STORE_API_BASE_URL ?? 'https://api.rebomi.app').replace(/\/+$/, '')
const webBaseUrl = (process.env.STORE_WEB_BASE_URL ?? 'https://rebomi.app').replace(/\/+$/, '')

for (const [name, url] of [
  ['STORE_API_BASE_URL', apiBaseUrl],
  ['STORE_WEB_BASE_URL', webBaseUrl],
]) {
  if (!url.startsWith('https://')) throw new Error(`${name} 은 https 주소여야 합니다: ${url}`)
}

// Vite 는 같은 이름이면 `.env` 보다 프로세스 환경변수를 먼저 쓴다. 매니페스트(dotenv)도 그렇다.
process.env.VITE_API_BASE_URL = apiBaseUrl
process.env.VITE_WEB_BASE_URL = webBaseUrl

await build({ root, mode: 'production', build: { outDir, emptyOutDir: true } })

async function filesUnder(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(dir, entry.name)
      return entry.isDirectory() ? filesUnder(path) : [path]
    }),
  )
  return nested.flat().sort()
}

const outPath = join(root, outDir)
const paths = (await filesUnder(outPath)).filter(
  // Vite 가 남기는 빌드 기록. 확장이 쓰지 않고, 스토어는 `.` 으로 시작하는 폴더를 경고한다.
  (path) => !relative(outPath, path).startsWith('.vite'),
)
const files = await Promise.all(
  paths.map(async (path) => ({
    name: relative(outPath, path).replaceAll('\\', '/'),
    data: await readFile(path),
  })),
)

// 확인 1: 매니페스트가 운영 API 오리진 하나만 요청한다.
const manifestFile = files.find((file) => file.name === 'manifest.json')
if (!manifestFile) throw new Error('빌드 결과에 manifest.json 이 없습니다')
const manifest = JSON.parse(manifestFile.data.toString('utf8'))
const hosts = JSON.stringify(manifest.host_permissions)
if (hosts !== JSON.stringify([`${apiBaseUrl}/*`])) {
  throw new Error(`host_permissions 가 운영 API 오리진 하나가 아닙니다: ${hosts}`)
}

// 확인 2: 개발용 주소가 어디에도 없다.
for (const file of files) {
  if (
    /\.(js|json|html|css)$/.test(file.name) &&
    /localhost|127\.0\.0\.1/.test(file.data.toString('utf8'))
  ) {
    throw new Error(`${file.name} 에 개발용 주소(localhost)가 들어 있습니다`)
  }
}

/** 표준 zip (deflate). 시각은 고정해 같은 입력이면 같은 파일이 나온다. */
function zip(entries) {
  const DOS_TIME = 0
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1
  const locals = []
  const centrals = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8')
    const packed = deflateRawSync(data, { level: 9 })
    const header = Buffer.alloc(26)
    header.writeUInt16LE(20, 0) // 풀 때 필요한 버전
    header.writeUInt16LE(0x0800, 2) // 이름이 UTF-8
    header.writeUInt16LE(8, 4) // deflate
    header.writeUInt16LE(DOS_TIME, 6)
    header.writeUInt16LE(DOS_DATE, 8)
    header.writeUInt32LE(crc32(data), 10)
    header.writeUInt32LE(packed.length, 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt16LE(nameBytes.length, 22)
    header.writeUInt16LE(0, 24)

    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), header, nameBytes, packed])
    // 중앙 목록의 항목: 로컬 헤더와 같은 26바이트 뒤에 주석 길이·디스크·속성(모두 0)과 로컬 헤더의 위치.
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    centrals.push(
      Buffer.concat([Buffer.from([0x50, 0x4b, 0x01, 0x02, 20, 0]), header, tail, nameBytes]),
    )
    locals.push(local)
    offset += local.length
  }
  const central = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, central, end])
}

const zipName = `rebomi-extension-${manifest.version}.zip`
await writeFile(join(root, zipName), zip(files))

console.log(`\n운영 빌드: apps/extension/${outDir}/ (압축 풀린 확장으로 불러와 확인)`)
console.log(`스토어에 올릴 파일: apps/extension/${zipName} (${files.length}개 파일)`)
console.log(`API ${apiBaseUrl} · 웹 ${webBaseUrl} · 버전 ${manifest.version}`)
