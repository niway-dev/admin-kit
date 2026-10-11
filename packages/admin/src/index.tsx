// The static admin panel lands here (NIW2-249).
export const adminScaffold = { package: '@admin-kit/admin', status: 'scaffold' } as const

export function AdminPanel() {
  return <div data-admin-kit="panel">admin-kit</div>
}
