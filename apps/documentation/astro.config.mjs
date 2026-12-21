// @ts-check
import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'

// https://astro.build/config
export default defineConfig({
  integrations: [
    starlight({
      title: 'Admin Kit',
      defaultLocale: 'en',
      locales: {
        root: { label: 'English', lang: 'en' },
      },
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/niway-dev/admin-kit' }],
      sidebar: [
        {
          label: 'Start',
          items: [
            { slug: 'index' },
            { slug: 'getting-started' },
            { slug: 'production-checklist' },
            { slug: 'providers' },
            { slug: 'cli' },
          ],
        },
        {
          label: 'Add-ons',
          items: [{ slug: 'waitlist' }, { slug: 'early-access' }, { slug: 'features' }],
        },
        {
          label: 'Interface',
          items: [{ slug: 'admin-panel' }],
        },
      ],
    }),
  ],
})
