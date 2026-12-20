# Releasing Klappe

For maintainers. People who run Klappe follow [UPDATE.md](UPDATE.md), which merges `main`, so `main`
must always be safe to deploy.

1. **While working:** add a line to `Unreleased` in [CHANGELOG.md](../CHANGELOG.md) for every change
   people notice, and name new migrations there. If an existing instance needs a new secret, variable
   or binding, add a section to "What each release needs" in UPDATE.md and UPDATE.de.md in the same
   pull request.
2. **To release,** open a pull request that
   - sets `version` in `package.json`, the only place the version is stored (Settings reads it at
     build time). Before 1.0: raise the middle number (0.1.0 → 0.2.0) for new features, or when an
     instance needs action or gets new migrations; raise the last number (0.1.0 → 0.1.1) for
     everything else;
   - renames `Unreleased` in CHANGELOG.md to the version and date, and adds a new empty `Unreleased`
     above it;
   - gives the matching sections in both UPDATE files the version number.
3. **After merging,** tag the commit on `main`: `git tag v0.2.0 && git push origin v0.2.0`.

Never edit a migration that has been on `main`. Dropping or renaming a column stops the previous
version from working, so say in the release's section that going back needs the database restore too.
