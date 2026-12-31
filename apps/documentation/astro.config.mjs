// @ts-check
import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'
import starlightLlmsTxt from 'starlight-llms-txt'

// https://astro.build/config
export default defineConfig({
  site: 'https://admin-kit.niway.dev',
  integrations: [
    starlight({
      title: 'Admin Kit',
      // Serves /llms.txt, /llms-full.txt and /llms-small.txt for coding agents.
      plugins: [
        starlightLlmsTxt({
          projectName: 'Admin Kit (niway-admin-kit)',
          description:
            'Waitlist, early access and feature flags for an existing app: admin panel, migrations and backend logic, in your own database or as a separate service.',
          details:
            'To install it into an app, read https://admin-kit.niway.dev/agents/ first. The npm package is `niway-admin-kit`, not `admin-kit`.',
          promote: ['index*', 'agents*', 'getting-started*', 'cli*'],
        }),
      ],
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
            { slug: 'where-data-lives' },
            { slug: 'agents' },
            { slug: 'production-checklist' },
            { slug: 'providers' },
            { slug: 'cli' },
          ],
        },
        {
          label: 'Add-ons',
          items: [
            { slug: 'waitlist' },
            { slug: 'early-access' },
            { slug: 'features' },
            { slug: 'access-policies' },
          ],
        },
        {
          label: 'Interface',
          items: [{ slug: 'admin-panel' }],
        },
      ],
    }),
  ],
})
