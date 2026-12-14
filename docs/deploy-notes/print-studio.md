# Print Studio — deployment checklist

Model in Sculta → preview → save → queue → slice on the droplet → bridge on
the printer → Creality K2 Plus. Five pieces, deployed in this order.

## 1. Database (Supabase droplet)

```bash
ssh root@198.211.113.144 "docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1" \
  < supabase/migrations/20261214120000_print_studio.sql
```

Creates `gw_print_designs`, `gw_printers`, `gw_print_jobs`, the private
`print-studio` bucket, the `print_studio` module (opt-in; `main` and `kevin`
opted in), and marks the bucket sensitive. Other tenants: insert a row in
`gw_tenant_module_optins`.

## 2. Sculta service (modeling droplet, e.g. 138.197.226.60)

`scripts/install-droplet.sh` in the sculta repo installs `sculta-server` on
`127.0.0.1:8080`. Expose it to the edge functions behind nginx with a shared
key, so only GleeWorld can reach it:

```nginx
server {
  listen 443 ssl; server_name sculta.gleeworld.org;   # certbot as usual
  location / {
    if ($http_x_sculta_key != "<long random string>") { return 403; }
    client_max_body_size 20m;
    proxy_pass http://127.0.0.1:8080;
  }
}
```

## 3. Edge functions

```bash
supabase functions deploy sculta-eval
supabase functions deploy print-bridge
supabase secrets set SCULTA_API_BASE=https://sculta.gleeworld.org SCULTA_API_KEY=<same long random string>
```

`print-bridge` authenticates with a per-printer token, not a JWT
(`verify_jwt = false` in `supabase/config.toml`).

## 4. Slicer worker (any droplet with ~1 GB free)

`worker/print-slicer/README.md`: install OrcaSlicer's AppImage, extract it,
set `/etc/gleeworld-print-slicer.env`, enable the systemd unit. Do the manual
slice in the README once before trusting it.

## 5. Bridge on the printer

`worker/print-bridge/README.md`: root the K2 Plus, add the printer in Print
Studio (copy the one-time token), copy `bridge.py` + env + init script to
the printer, start it. The printer shows **Idle** in the Printers tab.

## Smoke test, end to end

1. Print Studio → Design: keep the starter mug, press **Preview**. A 4-view
   render appears (proves 2 + 3).
2. **Save design**, then **Print…** → pick the printer → **Queue print**.
3. Jobs tab: `Queued` → `Slicing` → `Ready to print` within a minute
   (proves 4), then `Sending to printer` → `Printing` with a progress bar
   (proves 5). Cancel from the app stops the printer within one poll.

## Where to look when it doesn't

| Symptom | Look at |
|---|---|
| Preview says the service is not configured | `SCULTA_API_BASE` secret; `curl -H 'x-sculta-key: …' https://sculta…/health` |
| Jobs stay `Queued` | `journalctl -u gleeworld-print-slicer -f` on the slicer droplet |
| Jobs `Failed` right after slicing | the job's `slicer_log` column; usually a missing profile path or OrcaSlicer needing `ORCA_PREFIX=xvfb-run -a` |
| Printer stays Offline | `/mnt/UDISK/gleeworld-bridge/bridge.log` on the printer; token, anon key, or outbound HTTPS |
| Jobs stay `Ready to print` | printer not Idle, or bridge not running |
