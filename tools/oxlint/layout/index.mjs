import { definePlugin } from '@oxlint/plugins'
import noComments from './no-comments.mjs'

export default definePlugin({
  meta: { name: 'layout' },
  rules: {
    'no-comments': noComments
  }
})
