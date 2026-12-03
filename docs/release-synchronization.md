# EMERGENZ release synchronization

This repository has one authoritative production deployment path:

| Stage | Authority |
| --- | --- |
| Source repository | `FireFight221/hazmatiq` |
| Working branch | `development` |
| Production deployment branch | `current-hazscope-migration` |
| Render service | `emergenz` (`srv-davkdq0u01pc73f463b0`) |
| Render origin | `https://hazscope-app.onrender.com` |
| Public marketing site | `https://getemergenz.com` |

## Release gate

1. Preserve local work and audit both branches before resolving conflicts. Never reset, force-push, or discard legitimate changes.
2. Run the root typecheck, server typecheck, lint, full regression suite, production Docker build, and desktop/mobile browser smoke checks.
3. Confirm the release image starts, the manifest and facility inventory APIs respond, and plume workflows remain covered by regression tests. Do not deploy a release with unvalidated plume calculations.
4. Commit the validated release locally and push the same commit to `current-hazscope-migration` using the repository's GitHub authentication workaround:

   ```bash
   env -u GITHUB_TOKEN -u GH_TOKEN git push origin HEAD:current-hazscope-migration
   ```

5. Verify local `HEAD` equals `origin/current-hazscope-migration`. Render is configured for commit-based automatic deployment; do not trigger a duplicate manual deploy.
6. Monitor the Render deploy until it is `live`, then verify the Render origin, application startup, API, facility inventory, recent runtime logs, and the served build identifier.
7. Verify `getemergenz.com` separately. It is the public marketing site and must not be assumed to be the application origin. Only change Cloudflare DNS, proxying, or cache policy with explicit authorization and a verified target; do not purge caches speculatively.

## Cache and offline safety

Static JavaScript and CSS revisions must change with a release. The service worker uses network-first validation for application assets and replaces obsolete caches without deleting saved incidents, preferences, or unsynchronized user data. A release must be checked in a new browser session, a cached browser session, and a service-worker-controlled session before it is reported as live.

The completion standard is:

> Validated local release = GitHub `current-hazscope-migration` = live Render deploy = verified application origin.

The marketing domain is a separate verification target until its DNS and proxy configuration are intentionally changed.
