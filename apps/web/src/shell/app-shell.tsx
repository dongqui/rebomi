'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSyncExternalStore, type ReactNode } from 'react'
import { LIBRARY_PATH } from '@/library/library-query'
import { useLibraryContext } from '@/library/library-provider'
import { SEARCH_PATH } from '@/search/query'
import { SearchField } from '@/search/search-field'
import { Button } from '@/ui/buttons'
import { Bone } from '@/ui/skeleton'
import { useCopy } from './locale-context'

/**
 * 디자인(RebomiWeb)은 내비를 사이드바와 상단 바 두 가지로 그린다. 여기서는 860px 이하에서
 * 사이드바 대신 상단 바를 쓴다.
 */
const WIDE_QUERY = '(min-width: 861px)'

function subscribeWide(listener: () => void) {
  const query = window.matchMedia?.(WIDE_QUERY)
  query?.addEventListener('change', listener)
  return () => query?.removeEventListener('change', listener)
}

/**
 * 넓은 화면인가. 둘을 다 그려 놓고 CSS로 감추지 않는 이유: 같은 버튼이 문서에 두 번
 * 있으면 보조 기술과 테스트가 어느 쪽인지 가릴 수 없다. 이 화면은 로그인을 확인한 뒤
 * 브라우저에서만 그려지므로 서버와 어긋날 일이 없다.
 */
function useWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia?.(WIDE_QUERY).matches ?? true,
    () => true,
  )
}

const HOME_ICON = 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z'
const SEARCH_ICON = 'M10.5 3a7.5 7.5 0 1 0 0 15a7.5 7.5 0 0 0 0-15zM16 16l5 5'
const LIBRARY_ICON = 'M5 4h4v16H5zM10.5 4h4v16h-4zM16.5 6l3-1l2.5 14l-3 1z'
const ACCOUNT_ICON = 'M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0'

/** 마이페이지의 주소. 설정 화면을 따로 두지 않는다 (mypage.md MY-1). */
export const ACCOUNT_PATH = '/app/account'

/** 문의 폼의 주소. 마이페이지에서 들어온다 (mypage.md MY-6). */
export const CONTACT_PATH = '/app/contact'

/** 북마크 가져오기의 주소. 마이페이지에서 들어온다 (import.md §3). */
export const IMPORT_PATH = '/app/import'

/** 재노출 설정의 주소. 마이페이지와 홈에서 들어온다 (resurfacing.md RES-6). */
export const RESURFACING_SETTINGS_PATH = '/app/resurfacing'

/**
 * 요금제와 웹 결제의 주소. 마이페이지와 읽기 전용 안내(홈·저장·가져오기)에서 들어온다
 * (billing.md BILL-4).
 */
export const PLAN_PATH = '/app/plan'

const NavIcon = ({ d }: { d: string }) => (
  <svg
    width="22"
    height="22"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
)

const Brand = () => <div className="text-xl font-bold tracking-[-0.01em] text-strong">Rebomi</div>

/**
 * `/app` 아래 화면들의 공통 틀: 내비게이션과 상단 영역 (디자인 RebomiWeb).
 *
 * 상단 검색창은 어느 화면에서나 보인다. 내비는 홈·검색·보관함이다 (디자인 RebomiLibrary).
 * 휴지통은 보관함 화면 안의 보기라서 항목이 따로 없다.
 *
 * 내비 끝의 줄은 마이페이지로 가는 링크다 (디자인 RebomiLibrary의 내비, mypage.md MY-1.
 * RebomiWeb에는 같은 자리가 아직 "설정"으로 적혀 있다). 테마와 로그아웃은 그 화면에 있다.
 * 넓은 화면에서는 사이드바 맨 아래의 줄, 좁은 화면에서는 상단 바의 아이콘이다.
 */

/** 머리와 본문이 함께 쓰는 축. 넓은 화면에서 이 너비를 넘지 않고 가운데에 놓인다. */
const AXIS = 'mx-auto w-full max-w-[1120px]'

export function AppShell({ children }: { children: ReactNode }) {
  const copy = useCopy()
  const wide = useWide()
  const pathname = usePathname()
  const { openSaveLink } = useLibraryContext()

  // 문의 폼, 북마크 가져오기, 요금제, 재노출 설정은 마이페이지에서 들어가는 화면이라 같은 자리가 켜진다.
  const onAccount =
    pathname === ACCOUNT_PATH ||
    pathname === CONTACT_PATH ||
    pathname === IMPORT_PATH ||
    pathname === PLAN_PATH ||
    pathname === RESURFACING_SETTINGS_PATH

  const home = { href: '/app', label: copy.nav.home, icon: HOME_ICON }
  // 좁은 화면의 탭에는 검색이 없다 (디자인). 검색창이 늘 보여서 따로 갈 필요가 없다.
  const library = { href: LIBRARY_PATH, label: copy.nav.library, icon: LIBRARY_ICON }
  const items = wide
    ? [home, { href: SEARCH_PATH, label: copy.nav.search, icon: SEARCH_ICON }, library]
    : [home, library]

  const saveButton = (
    <Button variant="weak" size="M" onClick={openSaveLink}>
      {copy.saveLink}
    </Button>
  )

  return (
    <div className="flex min-h-dvh text-[15px] leading-normal">
      {wide && (
        <nav
          aria-label={copy.nav.label}
          className="sticky top-0 flex h-dvh w-56 flex-none flex-col gap-0.5 border-r border-line px-3 pt-5 pb-3"
        >
          <div className="px-3 pt-1 pb-5">
            <Brand />
          </div>
          {items.map((item) => {
            const current = pathname === item.href
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={current ? 'page' : undefined}
                className={`flex h-11 items-center gap-3 rounded-xl px-3 hover:bg-fill-pressed ${
                  current ? 'bg-fill font-semibold text-strong' : 'font-medium text-sub'
                }`}
              >
                <NavIcon d={item.icon} />
                <span>{item.label}</span>
              </Link>
            )
          })}
          <div className="flex-1" />
          <Link
            href={ACCOUNT_PATH}
            aria-current={onAccount ? 'page' : undefined}
            className={`flex h-11 items-center gap-3 rounded-xl px-3 hover:bg-fill-pressed ${
              onAccount ? 'bg-fill font-semibold text-strong' : 'font-medium text-sub'
            }`}
          >
            <NavIcon d={ACCOUNT_ICON} />
            <span>{copy.nav.account}</span>
          </Link>
        </nav>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* 머리와 본문은 같은 너비의 한 축에 놓인다 — 검색창의 왼쪽 끝과 저장 버튼의 오른쪽 끝이 본문의 양 끝이다. */}
        <header className="px-4 pt-4 pb-3 wide:px-8">
          <div className={`${AXIS} flex flex-wrap items-center gap-x-3 gap-y-2 wide:gap-x-4`}>
            {!wide && (
              <>
                <Brand />
                <nav aria-label={copy.nav.label} className="mx-1 flex gap-1">
                  {items.map((item) => {
                    const current = pathname === item.href
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        aria-current={current ? 'page' : undefined}
                        className={`flex h-10 items-center rounded-xl px-3.5 hover:bg-fill-pressed ${
                          current ? 'bg-fill font-semibold text-strong' : 'font-medium text-sub'
                        }`}
                      >
                        {item.label}
                      </Link>
                    )
                  })}
                </nav>
              </>
            )}
            {/* 아주 좁으면 검색창이 아래 줄을 통째로 쓴다. */}
            <SearchField className="order-last basis-full roomy:order-none roomy:max-w-[640px] roomy:flex-1 roomy:basis-0" />
            <div className="ml-auto flex items-center gap-2">
              {saveButton}
              {!wide && (
                <Link
                  href={ACCOUNT_PATH}
                  aria-label={copy.nav.account}
                  aria-current={onAccount ? 'page' : undefined}
                  className={`flex size-[38px] flex-none items-center justify-center rounded-[13px] hover:bg-fill-pressed ${
                    onAccount ? 'bg-fill text-strong' : 'text-icon'
                  }`}
                >
                  <NavIcon d={ACCOUNT_ICON} />
                </Link>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 pt-3 pb-16 wide:px-8">
          <div className={AXIS}>{children}</div>
        </main>
      </div>
    </div>
  )
}

/**
 * 로그인 여부를 확인하는 동안의 틀 (Issue #197). `AppShell` 과 같은 자리에 같은 크기의 상자를
 * 둔다 — 확인이 끝나 진짜 틀로 바뀔 때 아무것도 움직이지 않게 한다.
 *
 * 서버에서도 그려지므로 화면 너비는 CSS로 가른다(`AppShell` 은 브라우저에서만 그려져 JS로
 * 가른다). 통째로 `aria-hidden` 이라 같은 것이 두 번 있어도 보조 기술에는 보이지 않는다.
 */
export function AppShellSkeleton() {
  const copy = useCopy()
  return (
    <div role="status" className="flex min-h-dvh text-[15px] leading-normal">
      <span className="sr-only">{copy.home.loading}</span>
      <div
        aria-hidden="true"
        className="sticky top-0 hidden h-dvh w-56 flex-none flex-col gap-0.5 border-r border-line px-3 pt-5 pb-3 wide:flex"
      >
        <div className="px-3 pt-1 pb-5">
          <Brand />
        </div>
        {['w-10', 'w-10', 'w-14'].map((width, index) => (
          <div key={index} className="flex h-11 items-center gap-3 px-3">
            <Bone className="size-[22px] flex-none" />
            <Bone className={`h-3.5 ${width}`} />
          </div>
        ))}
        <div className="flex-1" />
        <div className="flex h-11 items-center gap-3 px-3">
          <Bone className="size-[22px] flex-none" />
          <Bone className="h-3.5 w-16" />
        </div>
      </div>

      <div aria-hidden="true" className="flex min-w-0 flex-1 flex-col">
        <div className="px-4 pt-4 pb-3 wide:px-8">
          <div className={`${AXIS} flex flex-wrap items-center gap-x-3 gap-y-2 wide:gap-x-4`}>
            <div className="wide:hidden">
              <Brand />
            </div>
            {/* 글자 수가 너비를 정하고, 너비가 줄바꿈을 정한다. 진짜 글자를 보이지 않게 넣는다. */}
            <div className="mx-1 flex gap-1 wide:hidden">
              {[copy.nav.home, copy.nav.library].map((label) => (
                <span
                  key={label}
                  className="flex h-10 items-center rounded-xl bg-fill px-3.5 font-medium text-transparent"
                >
                  {label}
                </span>
              ))}
            </div>
            <Bone className="order-last h-11 basis-full rounded-xl roomy:order-none roomy:max-w-[640px] roomy:flex-1 roomy:basis-0" />
            <div className="ml-auto flex items-center gap-2">
              <span className="inline-flex h-[38px] items-center rounded-xl bg-fill px-3.5 text-[15px] font-semibold text-transparent">
                {copy.saveLink}
              </span>
              <Bone className="size-[38px] flex-none rounded-[13px] wide:hidden" />
            </div>
          </div>
        </div>
        <div className="flex-1 px-4 pt-3 pb-16 wide:px-8" />
      </div>
    </div>
  )
}
