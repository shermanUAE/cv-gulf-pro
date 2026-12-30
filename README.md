# CV Gulf

A standalone UAE CV studio. Write in English or Arabic, keep both versions, and download PDF or Word. Drafts stay in the browser. Writing tools call xAI from Vercel functions, so the API key never reaches the client.

## Scripts

```bash
npm install
npm run dev
npm test
npm run typecheck
npm run build
```

## Environment

Copy `.env.example` to `.env` for local development, and set the same variables in the Vercel project.

| Variable | Required | Purpose |
| --- | --- | --- |
| `XAI_API_KEY` | For AI features | Server-only key for `https://api.x.ai/v1/chat/completions`. Do not prefix it with `VITE_`. |
| `XAI_MODEL` | No | Defaults to `grok-3-mini`. `grok-3` is a typical alternative. |
| `PAYNOW_INTEGRATION_ID` | For live payments | Paynow merchant id. Blank keeps checkout in demo mode. |
| `PAYNOW_INTEGRATION_KEY` | For live payments | Paynow integration key. Server-only. |
| `PAYNOW_RETURN_URL` | For live payments | Browser return URL after Paynow. |
| `PAYNOW_RESULT_URL` | For live payments | Server result callback. Verify the hash here. |
| `JOOBLE_API_KEY` | For live job search | Jooble REST API key. UAE keys are issued from `https://ae.jooble.org/api/about`. |
| `RAPIDAPI_KEY` | For live job search | RapidAPI key for JSearch (`jsearch.p.rapidapi.com`). |
| `JOBS_CACHE_TTL_SECONDS` | No | Redis/memory cache TTL for job search. Defaults to 10800 (3 hours). |
| `JOBS_SOURCE_TIMEOUT_MS` | No | Per-source timeout. Defaults to 8000. |
| `JOBS_GULFCAREERS_ENABLED` | No | Set to `false` to skip the Gulf Careers sitemap adapter without a deploy. Defaults to true. |
| `JSEARCH_DAILY_CAP` | No | Global JSearch upstream calls per UTC day. Defaults to 6. Cache hits do not count. |
| `JOOBLE_DAILY_CAP` | No | Global Jooble upstream calls per UTC day. Defaults to 90. Cache hits do not count. |
| `JOBS_GET_RATE_LIMIT` | No | GET `/api/jobs/search` requests allowed per IP or signed-in user in one window. Defaults to 60. |
| `JOBS_GET_RATE_WINDOW_SECONDS` | No | Window for `JOBS_GET_RATE_LIMIT`. Defaults to 600 seconds. |
| `FIRECRAWL_API_KEY` | For live job search and networking events | Blank skips the web-search adapter. LinkedIn guest search still runs. |
| `WHATSAPP_ACCESS_TOKEN` | For WhatsApp alerts | Meta Cloud API token. |
| `WHATSAPP_PHONE_NUMBER_ID` | For WhatsApp alerts | Meta sender phone number id. |
| `WHATSAPP_TEMPLATE_NAME` | For WhatsApp alerts | Approved template name. |
| `UPSTASH_REDIS_REST_URL` | To store alerts | Without Redis, alerts stay in demo mode. |
| `UPSTASH_REDIS_REST_TOKEN` | To store alerts | Server-only. |
| `CRON_SECRET` | No | If set, `/api/cron/job-alerts` requires `Authorization: Bearer`. |
| `AUTH_SECRET` | Recommended | Signs the HttpOnly session cookie. A preview secret is used when this is blank. |

Building, preview, and the labelled demo unlock work without Paynow, job-search, or WhatsApp credentials. Demo unlock is not a payment. The jobs panel does not invent listings when no job API key is set.

## Developer handoff

### Paynow (49 AED once)

The download dialog already explains that Paynow setup is pending and offers **Preview unlock (demo)**. That flag is stored only in this browser (`cv-gulf:lifetime`) and is labelled as a preview.

When the merchant account is ready:

1. Set `PAYNOW_INTEGRATION_ID`, `PAYNOW_INTEGRATION_KEY`, `PAYNOW_RETURN_URL`, and `PAYNOW_RESULT_URL` on Vercel.
2. Open `server/paynow.ts` and complete the TODOs: hash the initiate request with the integration key, POST it to Paynow, and return `redirectUrl` only from Paynow's response.
3. Implement the result URL so it checks the hash and accepts `Paid` only. Do not unlock from the browser return URL alone.
4. Keep the demo button labelled as a preview even after Paynow is live, or remove it once real checkout is verified.

`POST /api/checkout/create-session` currently returns `mode: "demo"` and `redirectUrl: null` until that work is done. `GET /api/checkout/verify` does not mark a session paid.

### Job search

`GET` and `POST /api/jobs/search` and `POST /api/jobs/match` run LinkedIn guest search, Firecrawl (`FIRECRAWL_API_KEY`), Jooble (`JOOBLE_API_KEY`), JSearch (`RAPIDAPI_KEY`), and Gulf Careers in parallel. LinkedIn and Gulf Careers need no key. Missing keys skip that adapter. Gulf Careers reads `https://gulfcareers.com/job-sitemap.xml`, caches the sitemap in Redis for 6 hours, filters job URLs by keyword and location, then fetches up to 5 public job pages for schema.org JobPosting JSON-LD. Set `JOBS_GULFCAREERS_ENABLED=false` to skip it. Edarabia is not fetched directly: its terms at `https://www.edarabia.com/terms-condition/` forbid scraping, crawling, and automated extraction. Jooble may still return Edarabia listings, which are labelled Edarabia. Each provider's raw results are cached by normalised query and country, so filter changes do not spend another API call. After dedupe and filters, results are interleaved round-robin by source so each source that returned jobs can appear on the first page. Search accepts `page` or `offset` and `limit` (default 10, max 50) and returns `total`, `page`, and `hasMore`. Later pages read the cached merged list and do not call upstream again. GET search is limited per IP and per signed-in user by `JOBS_GET_RATE_LIMIT` (default 60) over `JOBS_GET_RATE_WINDOW_SECONDS` (default 600). `JSEARCH_DAILY_CAP` (default 6) and `JOOBLE_DAILY_CAP` (default 90) stop further paid upstream calls for the UTC day; capped providers are skipped and free sources still run. Adzuna is unused because its official country list has no Gulf coverage.

Do not add sample jobs when every source returns nothing.

### Meta WhatsApp Business Cloud API

1. In Meta Business Manager, add WhatsApp and register the sender number.
2. Create a template with one body variable for the job lines, and wait until it is approved.
3. Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, and `WHATSAPP_TEMPLATE_NAME`.
4. Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` so `POST /api/alerts/whatsapp` can store numbers. Without Redis or Meta, the route returns `mode: "demo"` and sends nothing.
5. `GET /api/cron/job-alerts` runs Mondays at 08:00 UTC. It sends only when storage, a job API, and WhatsApp are all configured, and only for jobs the aggregator returned. Optional `CRON_SECRET` must match `Authorization: Bearer`.
6. The sender in `server/alerts.ts` posts a template message to `https://graph.facebook.com/v21.0/{WHATSAPP_PHONE_NUMBER_ID}/messages`. Adjust the template components if the approved template uses more than one variable.

`GET /api/health` reports `aiConfigured`, `firecrawlConfigured`, `paynowConfigured`, `whatsappConfigured`, and `storageConfigured`. It never returns secret values.

## Vercel

`vercel.json` builds the Vite app into `dist` and rewrites every non-API path to `index.html`. These files are the serverless routes:

- `GET /api/health` — configuration booleans only (`aiConfigured`, `firecrawlConfigured`, `paynowConfigured`, `whatsappConfigured`, `storageConfigured`)
- `POST /api/cv/draft` — draft a summary, skills, and bullets
- `POST /api/cv/summary` — rewrite the summary
- `POST /api/cv/bullets` — rewrite experience bullets
- `POST /api/cv/skills` — suggest skills
- `POST /api/cv/translate` — translate the active CV between English and Arabic
- `POST /api/cv/insights` — UAE sector guidance, labeled as AI-generated
- `POST /api/cv/match` — ATS-style match against a pasted job description
- `POST /api/cv/parse` — structure pasted text or an uploaded `.txt`, `.pdf`, or `.docx`
- `POST /api/cv/cover-letter` — draft a cover letter from a job description (free; no Paynow step)
- `POST /api/checkout/create-session` — Paynow stub; demo mode until credentials and the TODOs in `server/paynow.ts` are done
- `GET /api/checkout/verify` — does not unlock until a verified Paynow result exists
- `POST /api/jobs/search` and `POST /api/jobs/match` — multi-source job search, empty setup state without a job API key
- `POST /api/alerts/whatsapp` and `DELETE /api/alerts/whatsapp` — Meta WhatsApp alerts, demo mode without keys
- `GET /api/cron/job-alerts` — Monday alert cron

Functions allow up to 60 seconds. Request bodies stay under Vercel’s 4.5 MB limit; uploads are rejected above 3.5 MB.

### Job-hunting toolkit and mock interview

- `/toolkit`: always free. Interview preparation, follow-up rhythm, copyable emails, networking guidance and event search.
- `/applications`: always free for signed-in users. Stored in the browser and synced through `GET/PUT /api/applications` (Redis when configured).
- `POST /api/networking-events`: signed-in users only. Uses `FIRECRAWL_API_KEY`; without it the route returns `configured: false` and no events. It never invents events.
- `/mock-interview`: paid lifetime members only. `POST /api/mock-interview` checks the signed session and stored account (`unlocked`) and returns 401/402 otherwise. `action: "turn"` returns the interviewer's next spoken line; `action: "evaluate"` returns the scorecard JSON. Uses `XAI_API_KEY` / `XAI_MODEL` like the other AI routes.

## Templates

Classic, Modern, and Creative. Each one changes the PDF and Word structure. Older stored template values still open as one of these three. Arabic files embed IBM Plex Sans Arabic, keep phone and email runs left to right, and place Word bullets on the right.

Accounts use `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/unlock`, and `PUT /api/auth/library`. Passwords are hashed with scrypt. The session is an HttpOnly signed cookie. When Redis is configured, accounts and CV library metadata are stored there as well. Without it, the signed account cookie and the server process keep sign-in working. Lifetime access is a flag on the account. The unlock button is not a completed payment. Full CV bodies and the executive video stay in the browser’s IndexedDB. To move videos to private object storage, upload the blob inside `saveVideo` in `src/lib/library.ts` and keep only the object key. `api/auth/[...path].ts` is the seventh serverless function and delegates to the same router.
