export const REPOSITORY = 'https://github.com/niway-dev/admin-kit'

/** The header navigation, repeated in the mobile menu of the docs. */
export const mainLinks = [
  { label: 'Docs', href: '/getting-started/' },
  { label: 'Add-ons', href: '/#addons' },
  { label: 'Install', href: '/#install' },
]

export const footerGroups = [
  {
    label: 'Start',
    links: [
      { label: 'Getting started', href: '/getting-started/' },
      { label: 'Where the data lives', href: '/where-data-lives/' },
      { label: 'Convex', href: '/convex/' },
      { label: 'Install with an AI agent', href: '/agents/' },
      { label: 'Production checklist', href: '/production-checklist/' },
    ],
  },
  {
    label: 'Add-ons',
    links: [
      { label: 'People', href: '/people/' },
      { label: 'Waitlist', href: '/waitlist/' },
      { label: 'Early access', href: '/early-access/' },
      { label: 'Features', href: '/features/' },
    ],
  },
  {
    label: 'Package',
    links: [
      { label: 'npm', href: 'https://www.npmjs.com/package/niway-admin-kit' },
      { label: 'GitHub', href: REPOSITORY },
      { label: 'CLI', href: '/cli/' },
    ],
  },
]
