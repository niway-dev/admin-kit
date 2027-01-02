// @ts-check
import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'
import starlightLlmsTxt from 'starlight-llms-txt'
import { codeThemes } from './src/styles/code-themes.mjs'

// https://astro.build/config
export default defineConfig({
  site: 'https://admin-kit.niway.dev',
  integrations: [
    starlight({
      title: 'Admin Kit',
      customCss: ['./src/styles/theme.css', './src/styles/docs.css'],
      components: {
        ContentPanel: './src/components/starlight/ContentPanel.astro',
        Header: './src/components/starlight/Header.astro',
        PageFrame: './src/components/starlight/PageFrame.astro',
        PageSidebar: './src/components/starlight/PageSidebar.astro',
        PageTitle: './src/components/starlight/PageTitle.astro',
        Pagination: './src/components/starlight/Pagination.astro',
        Sidebar: './src/components/starlight/Sidebar.astro',
        ThemeSelect: './src/components/starlight/ThemeSelect.astro',
        TwoColumnContent: './src/components/starlight/TwoColumnContent.astro',
      },
      expressiveCode: { themes: codeThemes, styleOverrides: { codePaddingInline: '20px' } },
      // Serves /llms.txt, /llms-full.txt and /llms-small.txt for coding agents.
      plugins: [
        starlightLlmsTxt({
          projectName: 'Admin Kit (niway-admin-kit)',
          description:
            'Admin Kit gives your app an admin panel for managing users, invitations, waitlists, and early access. Choose the modules you need. Each comes with backend logic and migrations. The tables go in your own database, or the kit runs as a separate service. People is experimental. Feature flags and a feedback inbox are also included.',
          details:
            'To install it into an app, read https://admin-kit.niway.dev/agents/ first. The npm package is `niway-admin-kit`, not `admin-kit`.',
          // Keep only the default command of the package manager switch.
          customSelectors: { all: ['[data-llms-skip]'] },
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
            { slug: 'convex' },
            { slug: 'agents' },
            { slug: 'production-checklist' },
            { slug: 'providers' },
            { slug: 'cli' },
          ],
        },
        {
          label: 'Add-ons',
          items: [
            { slug: 'people' },
            { slug: 'waitlist' },
            { slug: 'early-access' },
            { slug: 'features' },
            { slug: 'banners' },
            { slug: 'feedback' },
            { slug: 'access-policies' },
            { slug: 'action-permissions' },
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
