'use client'

import type { ApiClient } from '@rebomi/api-client'
import { resurfacingFrequencySchema } from '@rebomi/api-contract'
import Link from 'next/link'
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ACCOUNT_PATH } from '@/shell/app-shell'
import { useCopy } from '@/shell/locale-context'
import { Button } from '@/ui/buttons'
import { Bone, Loading, TextBone } from '@/ui/skeleton'
import { createSettingsStore, type SettingsClient } from './settings-store'
import { PageFrame } from '@/ui/page-frame'

type Client = SettingsClient & Pick<ApiClient, 'getAccount'>

const cardClass = 'overflow-hidden rounded-[20px] border border-line bg-surface'
const rowClass =
  'flex min-h-[60px] w-full cursor-pointer items-center gap-3.5 border-t border-line px-5 py-2.5 transition-[background-color] duration-[120ms] first:border-t-0 hover:bg-fill'
const noteClass = 'mx-1 mt-2.5 text-sm leading-normal text-muted'

const Section = ({ title, children }: { title: string; children: (id: string) => ReactNode }) => {
  const id = useId()
  return (
    <section className="mt-8" aria-labelledby={id}>
      <h2 id={id} className="mb-2.5 text-sm leading-[1.4] font-semibold text-muted">
        {title}
      </h2>
      {children(id)}
    </section>
  )
}

/**
 * 재노출 설정 (디자인 RebomiSettings의 웹 판, resurfacing.md RES-3, RES-6, RES-8).
 *
 * 저장 버튼이 없다 — 바꾸면 바로 저장하고, 저장하지 못하면 되돌리고 이유를 보인다
 * (`settings-store.ts`). 재노출을 끄면 알림 스위치가 잠기고 꺼진 것으로 보인다. 수신 동의
 * 자체는 서버에 남아 있어, 다시 켜면 돌아온다.
 *
 * 디자인과 다른 것: 워드마크와 "마이페이지로"만 있는 상단 바 대신 `/app` 의 앱 틀 안에 놓고
 * 돌아가는 링크를 제목 위에 둔다(마이페이지·문의 폼과 같다). 가져온 폴더가 없으면 "가져온
 * 북마크가 아직 없어요" 카드 대신 묶음을 통째로 감춘다. 메일 안내는 "…com으로" 대신 "… 주소로"
 * 라고 적는다(조사). 푸시 스위치는 디자인에서도 앱에만 있다.
 */
export function ResurfacingSettingsScreen({ client }: { client: Client }) {
  const copy = useCopy()
  const t = copy.settings
  const radioName = useId()
  const [store] = useState(() => createSettingsStore({ client }))
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState)
  // 메일이 갈 주소. 받지 못해도 설정은 바꿀 수 있다.
  const [email, setEmail] = useState<string | null>(null)

  useEffect(() => {
    store.start()
  }, [store])

  useEffect(() => {
    let cancelled = false
    client.getAccount().then(
      (account) => {
        if (!cancelled) setEmail(account.email)
      },
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [client])

  const { load, values, folders, failure } = state
  const off = values?.frequency === 'off'

  return (
    <PageFrame
      head={
        <>
          <Link
            href={ACCOUNT_PATH}
            className="mb-2 inline-flex min-h-8 items-center text-[15px] text-link hover:underline"
          >
            {t.back}
          </Link>
          <h1 className="mb-3 text-[30px] leading-[1.15] font-bold tracking-[-0.015em] text-strong roomy:text-[40px] desk:text-[32px]">
            {t.title}
          </h1>
          <p className="text-sub">{t.sub}</p>
        </>
      }
    >
      {load.kind === 'loading' && (
        <Loading label={copy.home.loading}>
          <SettingsSkeleton />
        </Loading>
      )}

      {load.kind === 'failed' && (
        <div className="mt-8">
          <p role="alert" className="text-danger">
            {load.reason === 'unreachable' ? copy.errors.unreachable : t.loadFailed}
          </p>
          <div className="mt-3">
            <Button variant="weak" size="M" onClick={store.retry}>
              {copy.home.retry}
            </Button>
          </div>
        </div>
      )}

      {load.kind === 'ready' && values !== null && (
        <>
          {failure !== null && (
            <p
              role="alert"
              className="mt-5 rounded-[14px] border border-danger px-3.5 py-3 text-[15px] text-danger"
            >
              {failure === 'unreachable'
                ? copy.errors.unreachable
                : failure === 'readOnly'
                  ? copy.readOnly.change
                  : t.saveFailed}
            </p>
          )}

          <Section title={t.freqTitle}>
            {(id) => (
              <>
                <div role="radiogroup" aria-labelledby={id} className={cardClass}>
                  {resurfacingFrequencySchema.options.map((frequency) => (
                    <FrequencyRow
                      key={frequency}
                      name={radioName}
                      label={t.frequencies[frequency].label}
                      desc={t.frequencies[frequency].desc}
                      checked={values.frequency === frequency}
                      onPick={() => store.setFrequency(frequency)}
                    />
                  ))}
                </div>
                <p className={noteClass}>{t.freqNote}</p>
              </>
            )}
          </Section>

          {/* 가져온 폴더가 있을 때만 있다. 고르기 전에는 모두 빠져 있다 (resurfacing.md §5 대상 풀). */}
          {folders.length > 0 && (
            <Section title={t.foldTitle}>
              {() => (
                <>
                  <div className={cardClass}>
                    {folders.map((folder) => (
                      <label key={folder.path} className={rowClass}>
                        <span className="relative flex size-6 flex-none">
                          <input
                            type="checkbox"
                            checked={values.includedFolders.includes(folder.path)}
                            onChange={() => store.toggleFolder(folder.path)}
                            aria-label={folder.path}
                            className="peer size-6 cursor-pointer appearance-none rounded-lg border-2 border-muted bg-surface checked:border-brand checked:bg-brand"
                          />
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-[3px] text-on-brand opacity-0 peer-checked:opacity-100"
                          >
                            <path d="M6 12.5l4 4l8-9" />
                          </svg>
                        </span>
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-strong">
                          {folder.path}
                        </span>
                        <span className="flex-none text-sm text-muted tabular-nums">
                          {t.folderCount(folder.count)}
                        </span>
                      </label>
                    ))}
                  </div>
                  <p className={noteClass}>{t.foldNote}</p>
                </>
              )}
            </Section>
          )}

          <Section title={t.alertTitle}>
            {() => (
              <>
                <div className={cardClass}>
                  <SwitchRow
                    label={t.mail}
                    desc={t.mailDesc(email)}
                    checked={values.emailEnabled && !off}
                    disabled={off}
                    onChange={(checked) => store.setEmailEnabled(checked)}
                  />
                </div>
                {off && <p className={noteClass}>{t.alertOff}</p>}
              </>
            )}
          </Section>
        </>
      )}
    </PageFrame>
  )
}

/**
 * 불러오는 동안의 설정. 늘 있는 두 묶음(얼마나 자주, 알림)과 같은 상자를 쓴다. 가져온 폴더가
 * 있는 계정은 그 사이에 폴더 묶음이 더 있다.
 */
function SettingsSkeleton() {
  const t = useCopy().settings
  const titleClass = 'mb-2.5 text-sm leading-[1.4] font-semibold text-muted'
  const row =
    'flex min-h-[60px] items-center gap-3.5 border-t border-line px-5 py-2.5 first:border-t-0'
  const lines = (label: string, desc: string) => (
    <span className="min-w-0 flex-1">
      <span className="block leading-[1.4]">
        <TextBone className={label} />
      </span>
      <span className="mt-px block text-sm leading-[1.45]">
        <TextBone className={`${desc} max-w-full`} />
      </span>
    </span>
  )

  return (
    <>
      <section className="mt-8">
        <h2 className={titleClass}>{t.freqTitle}</h2>
        <div className={cardClass}>
          {resurfacingFrequencySchema.options.map((frequency) => (
            <div key={frequency} className={row}>
              <Bone className="size-6 flex-none rounded-full" />
              {lines('w-14', 'w-28')}
            </div>
          ))}
        </div>
        <p className={noteClass}>
          <TextBone className="w-64 max-w-full" />
        </p>
      </section>

      <section className="mt-8">
        <h2 className={titleClass}>{t.alertTitle}</h2>
        <div className={cardClass}>
          <div className={row}>
            {lines('w-24', 'w-60')}
            <Bone className="h-[30px] w-[50px] flex-none rounded-full" />
          </div>
        </div>
      </section>
    </>
  )
}

function FrequencyRow({
  name,
  label,
  desc,
  checked,
  onPick,
}: {
  name: string
  label: string
  desc: string
  checked: boolean
  onPick: () => void
}) {
  const labelId = useId()
  const descId = useId()
  return (
    <label className={rowClass}>
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onPick}
        aria-labelledby={labelId}
        aria-describedby={descId}
        className="size-6 flex-none cursor-pointer appearance-none rounded-full border-2 border-muted bg-surface checked:border-[7px] checked:border-brand"
      />
      <span className="min-w-0 flex-1">
        <span id={labelId} className="block leading-[1.4] text-strong">
          {label}
        </span>
        <span id={descId} className="mt-px block text-sm leading-[1.45] text-sub">
          {desc}
        </span>
      </span>
    </label>
  )
}

/** 스위치 줄. 진짜 체크박스를 그대로 쓰고 모양만 바꾼다 (디자인의 `.rbt-switch`). */
function SwitchRow({
  label,
  desc,
  checked,
  disabled,
  onChange,
}: {
  label: string
  desc: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  const labelId = useId()
  const descId = useId()
  return (
    <label
      className={`${rowClass} ${disabled ? 'cursor-default opacity-45 hover:bg-transparent' : ''}`}
    >
      <span className="min-w-0 flex-1">
        <span id={labelId} className="block leading-[1.4] text-strong">
          {label}
        </span>
        <span
          id={descId}
          className="mt-px block text-sm leading-[1.45] [overflow-wrap:anywhere] text-sub"
        >
          {desc}
        </span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        aria-labelledby={labelId}
        aria-describedby={descId}
        className="relative h-[30px] w-[50px] flex-none cursor-[inherit] appearance-none rounded-full bg-fill-pressed transition-[background-color] duration-200 after:absolute after:top-[3px] after:left-[3px] after:size-6 after:rounded-full after:bg-white after:shadow-[0_1px_3px_rgba(0,0,0,.2)] after:transition-transform after:duration-200 checked:bg-brand checked:after:translate-x-5 checked:after:bg-on-brand"
      />
    </label>
  )
}
