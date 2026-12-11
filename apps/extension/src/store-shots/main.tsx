/**
 * 스토어 스크린샷용 화면 (Issue #202). 확장에 들어가지 않는다 — `pnpm store:shots` 가 이
 * 페이지를 띄워 찍는다. 실제 팝업 컴포넌트를 가짜 서버 응답으로 그린다.
 *
 * `?state=saved|duplicate|signin|blocked|readonly&lang=ko|en&theme=light|dark`
 */
import { ApiError } from '@rebomi/api-client'
import type { Content, CreateContentStatus } from '@rebomi/api-contract'
import { createRoot } from 'react-dom/client'
import type { Capture } from '../capture/capture-tab.js'
import { Popup } from '../popup/Popup.js'
import type { PopupLocale } from '../popup/copy.js'
import './shots.css'

const params = new URLSearchParams(location.search)
const state = params.get('state') ?? 'saved'
const lang: PopupLocale = params.get('lang') === 'en' ? 'en' : 'ko'
if (params.get('theme') === 'dark') document.documentElement.style.colorScheme = 'dark'
else document.documentElement.style.colorScheme = 'light'

const PAGE = {
  ko: {
    url: 'slowletter.example/essays/notes-that-come-back',
    site: 'slowletter.example',
    kicker: '느린 편지 · 에세이',
    title: '저장만 하고 다시 보지 않는 글들에 대하여',
    body: '읽으려고 저장한 글은 대부분 다시 열리지 않는다. 문제는 의지가 아니라 구조다. 저장하는 순간과 필요한 순간 사이에는 아무도 다리를 놓아 주지 않는다. 그래서 좋은 글은 목록의 아래로, 더 아래로 가라앉는다.',
  },
  en: {
    url: 'slowletter.example/essays/notes-that-come-back',
    site: 'slowletter.example',
    kicker: 'Slow Letter · Essay',
    title: 'On the articles we save and never open again',
    body: 'Most of what we save to read later is never opened again. The problem is not willpower, it is structure. Nothing connects the moment you save something to the moment you need it, so good writing sinks down the list, and then further down.',
  },
}[lang]

/** 글의 대표 이미지 자리. 실제 사진을 쓰지 않는다. */
const IMAGE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="240"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9c9a8"/><stop offset="1" stop-color="#9aa7c7"/></linearGradient></defs><rect width="600" height="240" fill="url(#g)"/><circle cx="470" cy="80" r="46" fill="#f5f2ea" opacity="0.8"/><path d="M0 200 L150 130 L280 180 L420 110 L600 170 L600 240 L0 240 Z" fill="#1c1914" opacity="0.28"/></svg>',
)}`

const content: Content = {
  id: '0b0e7c7e-7b1f-4d0a-9d55-0d6f2f1f6a11',
  url: `https://${PAGE.url}`,
  title: PAGE.title,
  description: null,
  domain: PAGE.site,
  imageUrl: IMAGE,
  savedAt: '2026-12-10T03:00:00.000Z',
  source: 'extension',
  archiveState: 'saved',
  linkState: 'ok',
  extractionLevel: 'full',
  summaryStatus: 'pending',
  summary: null,
  summaryPoints: [],
  metadataStatus: 'pending',
  resurfacingIncluded: true,
  note: null,
}

const status: CreateContentStatus = state === 'duplicate' ? 'duplicate' : 'created'

const client = {
  refresh: () =>
    state === 'signin'
      ? Promise.reject(new ApiError({ code: 'UNAUTHENTICATED', message: '', status: 401 }))
      : Promise.resolve({ accessToken: 'shot' }),
  saveContent: () =>
    state === 'readonly'
      ? Promise.reject(new ApiError({ code: 'PAID_PLAN_REQUIRED', message: '', status: 403 }))
      : Promise.resolve({ status, content }),
  trashContent: () => Promise.resolve(content),
} as unknown as Parameters<typeof Popup>[0]['client']

const capture = (): Promise<Capture> =>
  Promise.resolve(
    state === 'blocked'
      ? { kind: 'unsupported' }
      : {
          kind: 'page',
          url: content.url,
          tabTitle: PAGE.title,
          page: { title: PAGE.title, description: null, imageUrl: IMAGE, body: PAGE.body },
        },
  )

const container = document.getElementById('root')
if (!container) throw new Error('#root 엘리먼트가 없습니다')

createRoot(container).render(
  <div className="shot" lang={lang}>
    <div className="shot-bar" aria-hidden="true">
      <span>←</span>
      <span style={{ opacity: 0.5 }}>→</span>
      <div className="shot-url">{state === 'blocked' ? 'chrome://settings' : PAGE.url}</div>
      <div className="shot-ext">R</div>
    </div>
    <div className="shot-page" aria-hidden="true">
      {state !== 'blocked' && (
        <>
          <p className="shot-kicker">{PAGE.kicker}</p>
          <h2 className="shot-headline">{PAGE.title}</h2>
          <p className="shot-body">{PAGE.body}</p>
          <img className="shot-figure" src={IMAGE} alt="" />
        </>
      )}
    </div>
    <div className="shot-pop">
      <Popup
        client={client}
        tokens={{ subscribe: () => () => {} }}
        capture={capture}
        openLogin={() => {}}
        openApp={() => {}}
        openPlan={() => {}}
        locale={lang}
      />
    </div>
  </div>,
)
