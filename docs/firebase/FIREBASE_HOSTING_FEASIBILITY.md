# Firebase Hosting feasibility — 2026-10-13

Conclusion: the existing Admin and `/a` Patient Portal can compile to a static
export without a UI redesign. Classic Hosting is a viable candidate for its free
frontend allowance, conditional on the browser/security/domain gates below. The
existing backend remains necessary and is billed independently. No cloud site or
custom domain was deployed.

## Executed isolated build

`node infra/firebase/hosting/build-static-poc.mjs` copies Admin into ignored
`.firebase-hosting-poc`, preserves dependencies through a local junction, adjusts
the copied tsconfig base, and uses `output: 'export'` with a distinct output
directory. It does not edit `apps/admin/next.config.ts`. Next.js 16.3.8 generates
`/`, `/a`, design preview, 404 and robots, plus existing public assets and chunks.

Two build discoveries were corrected locally: tsconfig was relative to the old
workspace location, and the constant `robots.ts` route needs `force-static` for
export. The installed Next documentation confirms that dynamic runtime headers
are not exported; the script generates equivalent Classic Hosting headers using
the **existing** Admin and portal CSP functions. Portal rules cover `/a`, its
exported `/a.html` and descendants. Automated HTTP tests found that Superstatic's
glob-slasher normalizes URLs to backslashes on Windows, breaking glob matching.
The generator now uses official RE2-compatible regex patterns matching both slash
forms. Actual portal headers are verified over HTTP; dependencies were not patched.

## Compatibility review

| Concern                | Finding / required verification                                                                                                                                                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routing                | Main app uses client URL state, workspace switches and dynamic imports; fixed `/a` uses a fragment, not an unknown server route. Clean URLs serve exported files, no catch-all rewrite of `/a` to Admin. Existing deep-link tests retained.                                                                                   |
| Authentication         | Access tokens stay in memory and API calls use credentialed cookies. Existing Strict cookies require **same-site** HTTPS frontend/API domains, e.g. admin and api subdomains of the same owned domain. A default web.app site calling an unrelated API domain is unsuitable. Preserve explicit CORS and portal Origin checks. |
| MUI/hydration          | Existing MaterialProvider retained, production prerender succeeds. Browser tests include hydration/runtime failures, MUI, responsive flows, keyboard booking and Axe checks.                                                                                                                                                  |
| Dynamic imports        | Existing next/dynamic workspace modules compile into static chunks. No SSR-only request data, Server Actions or user-specific HTML generation was added.                                                                                                                                                                      |
| Images/assets          | Existing public clinic-pattern SVG copied; asset response asserted. No new optimized next/image dependency. Keep logos and URLs within existing CSP.                                                                                                                                                                          |
| API configuration      | Build with NEXT_PUBLIC_API_BASE_URL for the authorized API; no secret belongs in NEXT_PUBLIC. The POC defaults to local API origin and must be rebuilt for staging.                                                                                                                                                           |
| CSP and portal privacy | Separate `/a` CSP excludes Meta script/frame sources, with no-store, no-referrer, noindex/noarchive, nosniff and frame denial. Exact HTTP headers are tested against Hosting emulator.                                                                                                                                        |
| Domains/TLS            | Classic Hosting supports managed TLS/custom domains; DNS verification is external and was not performed. Require same-site domain before real cookie-auth acceptance.                                                                                                                                                         |
| Browser coverage       | Retained critical browser fixture tests run against exported assets, not next dev. See actual results and browser failures in test report. Mock API fixtures prove frontend behavior, not production API connectivity.                                                                                                        |
| Monorepo               | Locked pnpm workspace dependencies are retained; standalone production build remains available. The static copy adds no replacement package or UI data source.                                                                                                                                                                |

## Reproduce locally

```powershell
pnpm install --frozen-lockfile
$env:NEXT_PUBLIC_API_BASE_URL='http://localhost:3001/api/v1'
$env:DESIGN_SYSTEM_PREVIEW_ENABLED='true' # local browser fixture only
node infra/firebase/hosting/build-static-poc.mjs
pnpm --filter @clinic/firebase-poc exec firebase emulators:start --project demo-clinic-firebase-hosting --config ../../.firebase-hosting-poc/firebase.json --only hosting
# In another shell:
pnpm --filter @clinic/admin exec playwright test --config playwright.firebase.config.ts --project=chromium
```

For a later explicitly authorized frontend staging deploy: build again with the
same-site staging API origin and preview disabled; review generated
`.firebase-hosting-poc/firebase.json`; authenticate to the **chosen staging**
Firebase project; deploy only Hosting with `firebase deploy --only hosting
--project <approved-staging-project> --config <absolute-generated-config-path>`.
No default project, paid backend or production DNS change is implied. Staging must
exercise actual login/refresh/logout and portal secure cookies over HTTPS.

## Free allowance and fallback

Classic Hosting has 10 GB content storage and 10 GB/month transfer at no cost;
Spark can disable the site after transfer allowance/grace, while Blaze bills
excess. Retained releases consume storage. Custom TLS/CDN does not remove API,
database, Tasks, logging, backup or Meta charges.
[Official Hosting quotas](https://firebase.google.com/docs/hosting/usage-quotas-pricing).

App Hosting is the fallback for future SSR requirements. It requires Blaze,
incurs compute/build/artifact/network charges, and supports pnpm/Turborepo subject
to framework/runtime buildpack compatibility. Current documented App Hosting
regions include Singapore/Taiwan, not India; check data handling and latency.
It does not solve the unrelated-domain cookie problem. An actual App Hosting
monorepo rollout has not been tested.
[Framework support](https://firebase.google.com/docs/app-hosting/frameworks-tooling),
[App Hosting locations](https://firebase.google.com/docs/app-hosting/about-app-hosting),
[Custom domains](https://firebase.google.com/docs/hosting/custom-domain).
