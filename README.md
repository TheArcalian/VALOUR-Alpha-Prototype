# VALOUR prototype (GOV.UK Prototype Kit)

This repository contains a V5.5 prototype for VALOUR built using the GOV.UK Prototype Kit.

## What’s in the prototype

- Home page location search (postcode or town) with map + list results
- Help directory page with filters and list/map views
- Handoff flow (options → preview → sent)
- Profile pages (signed-in and sign-in required)
- Share, referrals and useful links pages

## Tech stack

- GOV.UK Prototype Kit (Node.js + Nunjucks)
- GOV.UK Frontend components
- Leaflet for maps
- Geocoding:
  - postcodes.io (postcode lookup)
  - OpenStreetMap Nominatim (fallback for town/city lookup)

## Prerequisites

- **Node.js 22 or above** (the Prototype Kit is designed to work with Node.js v22+)
  - Docs: https://prototype-kit.service.gov.uk/docs/install/node
  - Linux install guide: https://prototype-kit.service.gov.uk/docs/install/node-linux
- npm (bundled with Node.js)
- Git (recommended)

## Run locally

1. Install dependencies:

   ```bash
   npm install
   ```

2. Start the prototype:

   ```bash
   npm start
   ```

   If your project uses a different script name, check `package.json` → `scripts`.

3. Open the URL shown in your terminal (typically `http://localhost:3000`).

## Key folders

- `views/` — Nunjucks templates
- `views/layouts/` — base layout (`main.html`)
- `app/routes.js` — server-side routing
- `app/data/centre-data.js` — centre list (dummy data for the prototype)
- `app/assets/javascripts/application.js` — client-side behaviour (maps, filtering, drawer)
- `app/assets/sass/application.scss` — prototype styles

## Data flow (how centres/services get into the UI)

For this prototype, centre data is stored in `app/data/centre-data.js` and injected into pages by the route handler.

Templates expose the data to the browser via a global:

- `window.__VALOUR_CENTRES__`

The client-side JS reads from that global to render the map/list results.

## Local vs hosted (what changes for a “real” service)

This prototype uses shortcuts that are fine for user research, but **must not** be carried into production:

- **Authentication**
  - The sign-in flow is a stub (`/auth/stub-login`).
  - In a real service this would be replaced with an approved authentication solution (for example, GOV.UK One Login) and proper session management.

- **Directory / centre data**
  - `app/data/*.js` contains **dummy** data.
  - In a real service this would come from a secure API/database with appropriate governance and audit.

- **Geocoding**
  - The browser calls postcodes.io / Nominatim directly.
  - In a real service you should proxy geocoding server-side with caching/rate limiting, and follow provider usage policies.

- **Secure transfer / handoff**
  - The “handoff” journey does **not** securely transmit information (for example, it does not integrate with an SFTP site, secure API gateway, or encrypted message queue).
  - In a real service, implement secure transport, encryption at rest/in transit, and least-privilege access controls.

## Known limitations

- Not production hardened (no threat modelling, pen test, monitoring, or incident processes).
- No secure data handoff (see above).
- External geocoding dependencies can rate limit or fail; error handling is user-friendly but the service is not resilient.
- Leaflet map is progressive enhancement — users can rely on list results if JS fails.

## Publishing (important)

If you publish your prototype online, it **must** be password-protected so the public do not mistake it for a real service.

- Publishing guide: https://prototype-kit.service.gov.uk/docs/publishing

## Maintenance notes

- Keep the Prototype Kit and GOV.UK Frontend versions up to date where possible.
- Prefer GOV.UK components and utility classes over custom CSS.
- When changing markup, preserve the IDs and `data-*` hooks used in `application.js`.
