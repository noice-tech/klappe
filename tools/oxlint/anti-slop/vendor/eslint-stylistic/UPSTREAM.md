# Readable-spacing rule provenance

Vendored from [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop/tree/13909c9e07590f5a85d93c62712259fe14a883f7),
revision `13909c9e07590f5a85d93c62712259fe14a883f7`:

- `src/rules/require-readable-spacing.ts` → `../../rules/require-readable-spacing.ts`
- `src/vendor/eslint-stylistic/padding-line-between-statements.ts`
- `src/vendor/eslint-stylistic/padding-line-ast.ts`
- `src/vendor/eslint-stylistic/padding-line-options.d.ts`

The anti-slop wrapper and AST adapters are MIT-licensed; its license is retained in
`../anti-slop.LICENSE`.

The padding implementation and option types originate from ESLint Stylistic
revision `435c3ea0fd26a5fef9042c4b36b6e165fbbf8d08`. Its OpenJS Foundation
and ESLint Stylistic license notices are retained in `LICENSE`.

The upstream Oxlint adapters are preserved. Local changes are formatting plus
one wrapper-policy exception: a defensive semicolon stays attached to its next
expression, matching oxfmt's semicolon-free output. Blank lines are still required
before the semicolon at module boundaries. A CLI fixture covers exact autofix
output and repeated-fix stability for this case.

No additional runtime dependencies are required. Knip ignores unused exported
types in the vendored options declaration so it can stay intact.

To update, fetch an explicit anti-slop revision, compare these files and its
`src/vendor/eslint-stylistic/UPSTREAM.md`, and retain both licenses.
Verify diagnostics, exact autofixes, and repeated-fix stability with
`pnpm --dir tools/oxlint/anti-slop test`. Run `pnpm lint` after integration.
