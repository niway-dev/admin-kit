// Monochrome syntax themes: weight and grey carry the structure, so color stays free for errors.
const theme = (type, { background, text, quiet }) => ({
  name: `admin-kit-${type}`,
  type,
  colors: { 'editor.background': background, 'editor.foreground': text },
  settings: [
    { settings: { foreground: text, background } },
    {
      scope: [
        'comment',
        'punctuation.definition.comment',
        'string',
        'punctuation.definition.string',
      ],
      settings: { foreground: quiet },
    },
    {
      scope: [
        'keyword.control',
        'storage.type',
        'storage.modifier',
        'keyword.operator.new',
        'keyword.operator.expression',
      ],
      settings: { foreground: text, fontStyle: 'bold' },
    },
    { scope: ['markup.inserted'], settings: { foreground: text, fontStyle: 'bold' } },
    { scope: ['markup.deleted'], settings: { foreground: quiet } },
  ],
})

export const codeThemes = [
  theme('dark', { background: '#0a0a0a', text: '#f4f4f4', quiet: '#b4b4b4' }),
  theme('light', { background: '#fbfbfb', text: '#111111', quiet: '#565656' }),
]
