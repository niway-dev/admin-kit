// The browser bundle `admin-kit up` serves: the kit's admin panel, calling the
// API the same server mounts. Built by `tsdown.up.config.ts` with React inside,
// and only ever served as a static file. It is not an importable module.

import { AdminPanel, createAdminKitClient } from '@admin-kit/admin'
import { createRoot } from 'react-dom/client'

const client = createAdminKitClient({ basePath: '/api/admin-kit' })

createRoot(document.getElementById('root')!).render(<AdminPanel client={client} />)
