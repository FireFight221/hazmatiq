# Canonical EMERGENZ opening smoke asset

The approved opening artwork is maintained in the application repository at:

`server/public/assets/emergenz-smoke-background-v2.webp`

| Property | Value |
| --- | --- |
| Dimensions | 1800 × 600 pixels |
| Format | WebP, VP8 |
| SHA-256 | `c3ab4365ba0b71a73957e4f2eeadec057590200b41e29950c21f1a402ef8169b` |
| Cache URL | `/assets/emergenz-smoke-background-v2.webp?v=opening-smoke-20261210` |
| CSS entry point | `server/public/opening-smoke.css` |
| Intended surfaces | Customer login, agency login, administrator login, owner authentication, application opening state |

Rendering requirements:

- Use the asset without recoloring, filtering, animation, stretching, or replacement.
- Preserve the deep navy/black field and silver-white smoke with cool blue undertones.
- Use `background-position: center`, `background-size: cover`, and `background-repeat: no-repeat`.
- Keep the logo stationary and centered; operational workspaces, maps, forms, reports, Settings, and Admin Portal application surfaces must not inherit this opening background.
- `prefers-reduced-motion` uses scroll attachment rather than introducing motion.
- Update the versioned cache query when the canonical asset changes; do not clear local incident records, offline queues, credentials, or preferences.

The public marketing site at `https://getemergenz.com` is a separate deployment. This record documents the application asset and does not authorize changes to that deployment.
