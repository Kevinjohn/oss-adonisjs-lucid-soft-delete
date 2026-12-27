# Releasing

Use `Added`, `Changed`, `Fixed` and `Removed` sections as applicable for new entries, with
breaking changes identified explicitly under `Changed`. Preserve published release wording;
apply this format prospectively rather than rewriting history for style.

1. On a branch, bump `version` in `package.json` and turn `## Unreleased` into
   `## <version> - <YYYY-MM-DD>` (add a new empty `## Unreleased` above it).
2. In the same branch, replace the previous version in the install commands in `README.md` and
   `README-AGENTS.md`, the release tag in `docs/guide/getting-started.md` and the version named in
   `docs/reference/README.md`.
3. Merge the PR.
4. Before dispatching `release`, run Code Conventions `release-readiness.yml` on `main`. Set
   `candidates` to `oss-adonisjs-lucid-soft-delete`, or to the comma-separated repository slugs for
   the complete release set. Use optional `proposals` for unpublished consumers. Wait for success.
   No cross-repository secret is needed; the gate fetches and verifies the public
   build-provenance-attested evidence bundle automatically.
5. Run Actions → release → Run workflow on `main` and set the required numeric `readiness_run`
   input to the successful readiness run ID.

The release is a GitHub prerelease with the tarball attached; its notes carry the install command
and the SHA-256. `pnpm release` (`bin/release_check.sh`) runs the local package gate; it refuses a
release when any reference step 2 lists names a version other than `package.json`.

The workflow refuses other branches and waits for the main `checks` run for the exact main
commit. All three database jobs must succeed. If there is no run, start `checks` on `main`. If a run fails, resolve CI before dispatching the
release again. The read-only `package` job reuses the readiness archive after checking its expected
name and SHA-256, then runs `bin/release_check.sh` to validate the local tag and changelog and
prepare release notes. It does not repack the candidate or run a consumer; release readiness ran
the consumer checks. The `release` job is the only one with `contents: write`; it downloads the
prepared artifact, checks that the remote tag is absent and `main` still matches the candidate,
publishes the prerelease, then verifies the published tag, asset digest and notes.

After every candidate in the release set is published, update the version index in
`oss-adonisjs-repos`, then run `pnpm verify:published <evidence-directory>` from Code Conventions.
See the [release candidate verification
procedure](https://github.com/Kevinjohn/oss-adonisjs-code-conventions#verify-a-release-candidate).
