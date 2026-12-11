import { defineConfig } from 'vite-plus'

export default defineConfig({
  lint: {
    plugins: ['oxc', 'typescript', 'unicorn', 'import'],
    jsPlugins: ['vite-plus/oxlint-plugin'],
    categories: {
      perf: 'error',
      correctness: 'error',
    },
    options: {
      typeAware: true,
      typeCheck: true,
    },
    env: {
      builtin: true,
    },
    rules: {
      'vite-plus/prefer-vite-plus-imports': 'error',
    },
  },
  fmt: {
    semi: false,
    singleQuote: true,
    sortImports: {
      groups: [
        'type-builtin',
        'builtin',
        'type-external',
        'external',
        'type-internal',
        'internal',
        'type-parent',
        'parent',
        'type-sibling',
        'sibling',
        'type-index',
        'index',
        'style',
        ['side_effect', 'side_effect_style'],
        'unknown',
      ],
    },
  },
})
