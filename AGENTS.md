# Certain Health — Web, Serverless API & Platform Deployment (`certain.fit`)

Before deploying, migrating Supabase, changing environment/auth behavior, or
modifying client-app / mobile API contracts, **read
[`.github/skills/deploy-certain-platform/SKILL.md`](.github/skills/deploy-certain-platform/SKILL.md)**
(canonical copy: `../skills/deploy-certain-platform/SKILL.md`).

Key rules enforced there:
1. **Never `vercel promote` a Preview deployment:** `SUPABASE_SERVICE_ROLE_KEY` in Vercel (`certain-health/certain-fit`) is scoped to `Production` only. Always deploy via a fresh `vercel --prod --yes` and push to GitHub `origin/main` so Git and Vercel stay synchronized.
2. **Supabase Mumbai (`xviqcnmvxxddnibnajko`):** Credentials live in `../.env` and `/opt/homebrew/bin/supabase` is logged in. Always run `python3 ../skills/deploy-certain-platform/scripts/backup_supabase_cloud.py` before executing DDL via `supabase db query --remote=xviqcnmvxxddnibnajko --yes -f <sql>`.
3. **`WORKOS_API_KEY` is optional:** Mobile/web API auth verifies RS256 JWTs against WorkOS public JWKS (`WORKOS_CLIENT_ID`). `/api/account/delete` must always wipe Supabase rows + private storage buckets (`blood-reports`, `checkin-photos`) even when `WORKOS_API_KEY` is unset.
4. **Embedded iOS Nutrition Bridge (`app-host.ts`):** Always resolve `window.webkit?.messageHandlers?.certainDiary` dynamically on each call (`getBridge()`), never once at module load time, because iOS `FoodWebWarmPool` prewarms `/app/nutrition?native=1` in the background.
