import type { ApiError } from '@admin-kit/core/client'
import { DataTable, EmptyState, FilterText, useAdminKit, type DataTableColumn } from '@admin-kit/ui'
import type { WaitlistApi } from '@admin-kit/waitlist/client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { formatShortDate } from './format'

const PAGE_SIZE = 25
const oneLine = { whiteSpace: 'nowrap' } as const

type RankedRow = {
  id: string
  email: string
  position: number
  referralCount: number | null
  referralRank: number
  createdAt: string | Date
}

/**
 * Pending entries by verified referrals, then original position. A view of its
 * own: the queue keeps its order and its actions.
 */
export function WaitlistRanking({ api: baseApi }: { api: WaitlistApi }) {
  const { t, locale } = useAdminKit()
  const api = baseApi as unknown as WaitlistApi<RankedRow>
  const [offset, setOffset] = useState(0)
  const [rows, setRows] = useState<RankedRow[] | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState<ApiError | null>(null)

  const requestId = useRef(0)
  const load = useCallback(async () => {
    const id = ++requestId.current
    setError(null)
    const result = await api.list({ sortBy: 'rank', limit: PAGE_SIZE, offset })
    if (id !== requestId.current) return
    if (result.error) {
      setError(result.error)
      return
    }
    setRows(result.data.entries)
    setTotal(result.data.total)
  }, [api, offset])

  useEffect(() => {
    void load()
  }, [load])

  const dash = t('common.none')
  const columns: DataTableColumn<RankedRow>[] = [
    {
      id: 'referralRank',
      header: t('waitlist.col.rank'),
      mono: true,
      cell: (row) => <span style={oneLine}>{`#${row.referralRank}`}</span>,
    },
    {
      id: 'email',
      header: t('waitlist.col.email'),
      mono: true,
      cell: (row) => <span style={oneLine}>{row.email || dash}</span>,
    },
    {
      id: 'referralCount',
      header: t('waitlist.col.referrals'),
      mono: true,
      cell: (row) => <span style={oneLine}>{row.referralCount ?? 0}</span>,
    },
    {
      id: 'position',
      header: t('waitlist.col.originalPosition'),
      mono: true,
      muted: true,
      cell: (row) => <span style={oneLine}>{`#${row.position}`}</span>,
    },
    {
      id: 'createdAt',
      header: t('waitlist.col.createdAt'),
      muted: true,
      cell: (row) => <span style={oneLine}>{formatShortDate(row.createdAt, locale) ?? dash}</span>,
    },
  ]

  return (
    <>
      <FilterText>{t('waitlist.ranking.hint')}</FilterText>
      <DataTable
        aria-label={t('waitlist.view.ranking')}
        rows={rows}
        columns={columns}
        error={error?.message}
        onRetry={() => void load()}
        page={{ offset, limit: PAGE_SIZE, total }}
        onPageChange={setOffset}
        empty={
          <EmptyState
            compact
            icon="list-ordered"
            title={t('waitlist.ranking.empty.title')}
            description={t('waitlist.ranking.empty.body')}
          />
        }
      />
    </>
  )
}
