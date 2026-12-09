# Restarting Blokmix

Blokmix was taken offline on December 9, 2026. The Laravel application and the public website live in separate GitHub repositories. Start with the last Laravel production commit, then review changes on both default branches before deploying.

| Component | Production setup before shutdown |
| --- | --- |
| Laravel app | [heyderekj/blokmix](https://github.com/heyderekj/blokmix), branch `main`, last deployed commit `ebfa0a29fd8ce66b8a9d1fe7ea087dfcc9b0df3e` |
| Laravel Cloud | Testament Made organization, app `blokmix`, environment `production`, region `us-east-1`, previous origin `https://blokmix-production-l9esns.laravel.cloud` |
| Compute | PHP 8.5, Node.js 26, one Flex 512 MiB app replica, hibernation enabled. Scheduler and Octane were off. There were no separate workers, cache, or WebSocket resources. |
| Database | Serverless Postgres 18, cluster `blokmix`, database `blokmix` attached to production. The cluster also contained an unused `production` database. The previous compute range was 0.25–0.25 CU with 300 seconds before hibernating and zero days of point-in-time retention. |
| Uploads | Private S3-compatible bucket `blokmix_production`, attached as the default Laravel disk `uploads`. It includes user uploads and published page files. |
| Public website and proxy | [heyderekj/blokmix.com](https://github.com/heyderekj/blokmix.com), Cloudflare Worker `blokmix-com`, custom domains `blokmix.com` and `www.blokmix.com`. The latter redirects to the apex. |
| Publishing | `blok.page` is a separate custom domain attached directly to Laravel Cloud. Keep it on a separate origin from the authenticated app. |
| Email | Laravel Cloud Email with Resend, sender `hello@notifications.blokmix.com`. Cloudflare hosts the sender DNS records. |
| Payments | Blokmix’s Polar organization. The signed webhook is `https://blokmix.com/api/polar/webhook`. Pricing is gated by `BLOKMIX_PRICING_ENABLED`. |

## Shutdown and archive

Laravel production was stopped and Push to Deploy was turned off. The Blokmix Postgres cluster and uploads bucket were detached and deleted after the exports were verified. The stopped environment, Resend sender configuration, and domain bindings are available for reconnection. The `Blokmix temporary shutdown` Cloudflare custom rule blocks requests to `blokmix.com` and `www.blokmix.com` while keeping the Worker and both domain bindings in place. The Laravel vanity URL and `blok.page` returned HTTP 404 while production was stopped. The `workers.dev` production URL is disabled. The website repository historically enables Worker preview URLs in `wrangler.jsonc`. Check that setting and disable previews separately if the environment needs to stay private.

The private archive is in the Mac owner’s home directory at `~/Blokmix-Archive/2026-12-09`. It contains production data and credentials. Keep it outside both Git repositories and grant access only to people authorized for production. The verified copy is on this Mac. Store an encrypted second copy if the archive is needed beyond this machine.

- `production-config.json` holds the saved Laravel environment configuration and its manually configured variables. Preserve the original `APP_KEY` when restoring encrypted application data. Provision fresh resource credentials and check the third-party credentials before use.
- `database/` contains a raw dump, a portable gzip-compressed SQL file, an archive table of contents, and a source table-row count file for each database. Both portable copies were restored into a disposable PostgreSQL 18 server and matched the source counts. The portable SQL omits Neon’s internal `pg_attver` column options so standard PostgreSQL can load it.
- `uploads/manifest.json` maps all 36 archived objects (794,086 bytes) to their original S3 keys, local files, SHA-256 checksums, and object headers. The local files are under `uploads/objects/`.
- `deployment.json` records the last production deployment commit. `SHA256SUMS` covers the archive files.

## Restore the backend

Set `BLOKMIX_ARCHIVE` to the local path to the archive. From that directory, run `shasum -a 256 -c SHA256SUMS` before importing files.

1. In Testament Made, reopen the existing Laravel Cloud environment or recreate it with the compute settings above. Keep automatic deployment off while restoring. If Laravel assigns a new origin, update references in the website Worker and review the app and browser extension origin allowlists. Leave public traffic blocked throughout validation.
2. Create a Serverless Postgres 18 cluster and an empty `blokmix` database. From a trusted machine, set the new database connection using libpq environment variables or a private password file and require TLS. Restore into the empty database before running Laravel migrations:

   ```sh
   set -o pipefail
   gzip -dc "$BLOKMIX_ARCHIVE/database/blokmix.portable.sql.gz" |
     psql --no-psqlrc --set=ON_ERROR_STOP=on --single-transaction --dbname=blokmix
   ```

   Compare table counts against `database/blokmix.rows`, then attach `blokmix` to the environment so Laravel Cloud injects its database settings. The empty historic `production` database can be recreated if needed.
3. Create a new private object bucket and attach it as the default `uploads` disk. Use new scoped credentials. Restore the archived objects to their original keys, including objects under `published/`, before enabling app traffic. With AWS CLI credentials scoped to the new bucket, set `BLOKMIX_BUCKET_ENDPOINT` and `BLOKMIX_BUCKET_NAME` to the values Laravel Cloud shows in **View credentials**. Use the S3 bucket identifier from those credentials. Then run in Bash:

   ```bash
   set -euo pipefail
   jq -c '.[]' "$BLOKMIX_ARCHIVE/uploads/manifest.json" |
     while IFS= read -r object; do
       file=$(jq -r '.file' <<< "$object")
       request=$(jq -c --arg bucket "$BLOKMIX_BUCKET_NAME" \
         '.headers + {Bucket: $bucket, Key: .key}' <<< "$object")
       aws --endpoint-url "$BLOKMIX_BUCKET_ENDPOINT" --region auto s3api put-object \
         --cli-input-json "$request" --body "$BLOKMIX_ARCHIVE/uploads/$file" >/dev/null
     done
   ```

   List the new bucket and compare object keys and sizes with the manifest. Check an uploaded asset and a published page through Laravel before reopening.
4. Put manually configured values back through Laravel Cloud’s environment or secret settings. Set `APP_URL` and `ASSET_URL` to `https://blokmix.com`, keep `SESSION_SECURE_COOKIE=true`, and leave `SESSION_DOMAIN` unset for host-only cookies. The app defaults `BLOKMIX_HOME_URL` to `https://blokmix.com` and `BLOKMIX_PUBLISH_URL` to `https://blok.page`. Reconnect the Resend Email resource and verify its DNS and sender. Review `TYPESAFE_API_KEY`, `ANTHROPIC_API_KEY`, and the Polar product and webhook settings as applicable. If enabling the agent connector, configure persistent Passport signing keys. If the previous signing keys are unavailable, have clients reconnect after generating a new pair. See the [agent handoff guide](agent-iterations.md).
5. Deploy the last production revision first. Use the build and deploy commands below. Test later application changes separately.

   Build

   ```sh
   composer install --no-dev --no-interaction --prefer-dist --optimize-autoloader
   npm ci --audit false
   npm run build:laravel
   ```

   Deploy

   ```sh
   php artisan migrate --force
   php artisan optimize
   ```

## Reconnect public traffic

1. In the website repository, set `APP_ORIGIN` in `wrangler.jsonc` to the verified Laravel Cloud origin. Keep its `worker/edge-paths.json` in sync with [the application’s routes](edge-paths.json). The Worker serves the Astro homepage and forwards account, workspace, API, OAuth, and short mix paths to Laravel. Cloudflare deployment through GitHub Actions uses the website repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
2. Confirm that Cloudflare still controls both website hostnames. Check the `blok.page` binding in Laravel Cloud. If recreating it, use the DNS records Laravel Cloud supplies for the new environment and wait for certificate verification. Verify that the publishing host serves published mixes with its separate security policy.
3. Verify application health, sign-in and session routing, an existing mix and its uploads, a published page, and password reset. If enabled, verify OAuth/MCP and test the Polar webhook in sandbox before taking payments. Confirm the apex homepage and `www` redirect. Use a restricted Cloudflare rule or test environment for these checks while keeping the site offline publicly.
4. Disable the `Blokmix temporary shutdown` rule when ready to reopen. Enable Push to Deploy only after deciding to resume automatic production releases.
