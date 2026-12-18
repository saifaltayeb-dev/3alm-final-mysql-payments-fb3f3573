# 3ALM ELSHABAB — React frontend (Vite)

React + Vite frontend. In production the Node server (`../server/server.js`) serves the built `dist/` itself (SPA fallback), so it is one process and one URL: run `npm run build` at the project root, then `npm start`. For development use the Vite dev server below (proxy to the API). Maps use plain OpenStreetMap links/iframe (no library, no key).

## Run

Requirements: Node.js 22.13+ (already required by the backend).

```bash
# terminal 1 — the existing backend (unchanged), from the project root
npm start                      # http://localhost:3000

# terminal 2 — the React app
cd frontend
npm install
npm run dev                    # http://localhost:5173  (proxies /api and /uploads to :3000)
```

Production build:

```bash
npm run build                  # outputs frontend/dist
npm run preview                # serves dist at http://localhost:4173 with the same /api proxy
```

Backend on another port/host: `BACKEND_URL=http://localhost:4000 npm run dev`.

Why a proxy: the app must be same-origin with the API (the backend's session cookie is `SameSite=Lax` and it rejects writes whose `Origin` differs from `Host`). `vite.config.js` handles that for both `dev` and `preview`.

## Structure

```
frontend/
  index.html  vite.config.js  package.json
  public/images/            copied from public/images (stadium photos, placeholder)
  src/
    main.jsx  App.jsx       entry + routes (+ redirects for old *.html links)
    styles/                 the 4 original CSS files, byte-identical
    layouts/MainLayout.jsx  sidebar, bottom nav, toast, footer, role guards
    pages/                  Home, Stadiums, Booking, MyBookings, Login, Register, Profile,
                            Contact, About, OwnerLogin, OwnerRegister, OwnerDashboard, Admin, NotFound
    components/             StadiumCard, StadiumModal, StadiumForm, FormParts
    context/                StoreContext (API state, was store.js), I18nContext, UIContext
    hooks/                  useValidation (was validators.js), useTick
    services/api.js         fetch wrapper (same error handling as before)
    i18n/                   dictionary.js (translations copied verbatim) + translate.js
    utils/ config.js
```

## Routes

| Old file | New route | Access |
|---|---|---|
| index.html | `/` | public |
| stadium.html | `/stadiums` | public |
| booking.html | `/booking?stadium=ID` | user |
| my-booking.html | `/my-booking` | user |
| login / register | `/login` `/register` | public |
| profile.html | `/profile` | user |
| contact / about | `/contact` `/about` | public |
| owner-register / owner-login | `/owner-register` `/owner-login` | public |
| owner-dashboard.html | `/owner-dashboard` | owner |
| admin.html | `/admin` | admin |

Old `*.html` URLs redirect to the new routes. Roles are enforced by the server; the UI guards are display-only, exactly as before.

## Language / theme

Arabic is the source text. English is applied at render time by `t()` using the original dictionary (`src/i18n/dictionary.js`, same keys and regex rules). To add a string: write it in Arabic in the JSX, wrap with `t()`, add its translation to the dictionary. Language and theme persist in `localStorage` (`3alm_lang`, `3alm_theme`) as before.

## Serving the build from `server.js` itself

Production: the backend now serves `dist/` with an SPA fallback (root `npm run build` then `npm start`). Set `SERVE_LEGACY=1` to serve the old `public/` pages instead.
