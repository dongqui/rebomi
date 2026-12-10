'use client'

import type { ApiClient } from '@rebomi/api-client'
import type { Account } from '@rebomi/api-contract'
import { usePathname, useRouter } from 'next/navigation'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { PLAN_PATH } from '@/shell/app-shell'
import { useCopy } from '@/shell/locale-context'
import { useToast } from '@/ui/toast'
import { HOME_PATH } from './library-query'
import { SaveLinkDialog } from './save-link-dialog'
import { useLibrary, type Library, type LibraryClient } from './use-library'

/**
 * 홈이 아는 요금제. `settled` 는 한 번이라도 물어서 답을 받았거나 받지 못했다는 것이다 — 그전에는
 * 읽기 전용인지 알 수 없어 홈이 "오늘의 재발견" 자리를 비워 둔다.
 */
export type KnownPlan = { value: Account['plan'] | null; settled: boolean }

type LibraryContextValue = {
  library: Library
  /** 링크 저장 대화상자를 연다. 상단 버튼과 첫 사용 안내가 함께 쓴다. */
  openSaveLink(): void
  /** 홈의 읽기 전용 안내를 정하는 요금제 (billing.md BILL-7). 받지 못했으면 값이 null이다. */
  plan: KnownPlan
}

const LibraryContext = createContext<LibraryContextValue | null>(null)

export function useLibraryContext(): LibraryContextValue {
  const value = useContext(LibraryContext)
  if (!value) throw new Error('LibraryProvider 안에서만 쓸 수 있습니다')
  return value
}

type Props = {
  client: LibraryClient & Pick<ApiClient, 'getAccount'>
  /** 처리 중인 항목을 다시 확인하는 간격. */
  pollMs?: number
  children: ReactNode
}

/**
 * 저장한 콘텐츠 목록과 링크 저장을 `/app` 의 화면들이 함께 쓰게 한다.
 *
 * 목록이 화면(홈)이 아니라 여기에 있는 이유: 저장 버튼은 앱 틀에 있고 저장한 결과는 홈의
 * 목록에 나타나야 한다.
 *
 * 요금제도 여기서 받는다 — 홈에 들어설 때마다 한 번(`GET /me`). 읽기 전용 계정에게 홈이 안내를
 * 보이고 "오늘의 재발견"을 감추는 데만 쓴다. 받지 못하면 알던 값을 그대로 둔다. 저장은 요금제를
 * 보고 미리 막지 않는다: 서버가 읽기 전용이라 거부하면(403 `PAID_PLAN_REQUIRED`) 대화상자를 닫고
 * 이유와 "구독하기"가 달린 알림을 띄운다 (디자인 rebomi-kit의 저장 거부, Issue #221의 결정).
 */
export function LibraryProvider({ client, pollMs = 3000, children }: Props) {
  const copy = useCopy()
  const toast = useToast()
  const router = useRouter()
  const pathname = usePathname()
  const library = useLibrary(client, pollMs)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [plan, setPlan] = useState<KnownPlan>({ value: null, settled: false })

  // 결제하고 돌아오면 안내가 사라져야 하므로 홈에 들어설 때마다 다시 받는다.
  const atHome = pathname === HOME_PATH
  useEffect(() => {
    if (!atHome) return
    let cancelled = false

    client.getAccount().then(
      (account) => {
        if (!cancelled) setPlan({ value: account.plan, settled: true })
      },
      () => {
        if (!cancelled) setPlan((current) => ({ ...current, settled: true }))
      },
    )

    return () => {
      cancelled = true
    }
  }, [client, atHome])

  const openSaveLink = useCallback(() => {
    toast.dismiss()
    setDialogOpen(true)
  }, [toast])

  const value = useMemo(() => ({ library, openSaveLink, plan }), [library, openSaveLink, plan])

  return (
    <LibraryContext.Provider value={value}>
      {children}

      {dialogOpen && (
        <SaveLinkDialog
          onSave={library.save}
          onClose={() => setDialogOpen(false)}
          onCreated={() => {
            setDialogOpen(false)
            toast.show(copy.saveDialog.created)
          }}
          onRefused={() => {
            setDialogOpen(false)
            // 서버가 읽기 전용이라고 알려 준 것이다. 홈의 안내도 그에 맞춘다.
            setPlan({ value: 'read_only', settled: true })
            toast.show(copy.readOnly.save, {
              label: copy.readOnly.subscribe,
              run: () => router.push(PLAN_PATH),
            })
          }}
        />
      )}
    </LibraryContext.Provider>
  )
}
