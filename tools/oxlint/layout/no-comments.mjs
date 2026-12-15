import { defineRule } from '@oxlint/plugins'

const ALLOWED_COMMENT =
  /^\s*(?:eslint-disable|eslint-enable|oxlint-disable|oxlint-enable|@ts-expect-error|@ts-ignore|@ts-nocheck|prettier-ignore|oxfmt-ignore|@vite-ignore\b|webpackIgnore\b|@vitest-environment\b|@jest-environment\b|[#@]__PURE__|\/\s*<reference\s|EXTERNAL:)|^\s*(?:glsl|wgsl|html|css|sql|graphql)\s*$|\bSAFETY\s*:|^\s*(?:Auto-)?[Gg]enerated by\b|\bCopyright\b|SPDX-License-Identifier|@license\b/

export default defineRule({
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Ban comments except tool directives, doc comments, template language tags, SAFETY and EXTERNAL notes, and license or generated-file headers'
    },
    messages: {
      noComment:
        'Delete this comment. Make the code say it through names, types, or structure. Only behavior forced by a dependency, platform, or protocol may stay, as an `EXTERNAL:` note.'
    },
    schema: []
  },
  create(context) {
    return {
      Program() {
        let allowedLineEnd = -1

        for (const comment of context.sourceCode.getAllComments()) {
          const continuation =
            comment.type === 'Line' &&
            comment.loc.start.line === allowedLineEnd + 1

          const allowed =
            comment.type === 'Shebang' ||
            (comment.type === 'Block' && comment.value.startsWith('*')) ||
            continuation ||
            ALLOWED_COMMENT.test(comment.value)

          allowedLineEnd =
            allowed && comment.type === 'Line' ? comment.loc.end.line : -1

          if (!allowed) {
            context.report({ messageId: 'noComment', loc: comment.loc })
          }
        }
      }
    }
  }
})
