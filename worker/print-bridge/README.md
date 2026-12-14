# Print bridge (runs on the printer)

`bridge.py` is the piece that actually reaches the printer. GleeWorld's
servers cannot open a connection into a home network, so the bridge polls
GleeWorld instead: it sends a heartbeat with the printer's state, claims the
next sliced job for this printer, downloads the G-code, uploads it to
Moonraker with `print=true`, and reports progress until the print finishes.

Standard-library Python 3, no pip. It is written to run on a rooted Creality
K2 Plus, where Moonraker already listens on `127.0.0.1:7125`, but it runs the
same on a Raspberry Pi or a Mac on the printer's network with `MOONRAKER_URL`
pointed at the printer.

## 1. Root the K2 Plus and confirm Moonraker

On the touchscreen: Settings → Root account information → accept → note the
password. Then from your computer:

```bash
ssh root@<printer-ip>
passwd                                   # change the default root password
which python3 && python3 --version       # Klipper ships Python 3
curl -s http://127.0.0.1:7125/server/info | head -c 200   # Moonraker answers
ls /mnt/UDISK/printer_data/gcodes        # where uploads land
```

Fluidd is on port 4408 of the printer if you want a second pair of eyes.

## 2. Add the printer in GleeWorld

Print Studio → Printers → Add printer. GleeWorld shows a **token once**.
Copy it now; it is stored only as a hash.

## 3. Install the bridge on the printer

From this folder on your computer:

```bash
ssh root@<printer-ip> 'mkdir -p /mnt/UDISK/gleeworld-bridge'
scp bridge.py root@<printer-ip>:/mnt/UDISK/gleeworld-bridge/
scp gleeworld-bridge.env.example root@<printer-ip>:/mnt/UDISK/gleeworld-bridge.env
scp S99gleeworld-bridge root@<printer-ip>:/etc/init.d/
ssh root@<printer-ip> 'vi /mnt/UDISK/gleeworld-bridge.env'   # paste the token + anon key
```

`GLEEWORLD_ANON_KEY` is the public anon key from your site's
`/tenant-config.json` (Kong wants it as `apikey`). Then:

```bash
ssh root@<printer-ip> 'chmod +x /etc/init.d/S99gleeworld-bridge && /etc/init.d/S99gleeworld-bridge start && sleep 3 && tail -5 /mnt/UDISK/gleeworld-bridge/bridge.log'
```

Within one poll interval the printer shows **Idle** with a fresh "last seen"
time in Print Studio. `/mnt/UDISK` survives firmware updates; the system
partition does not, so if `/etc/init.d` is wiped by an update, copy the init
script back.

## What it does with a job

1. `claim` → GleeWorld marks the job `sending` and returns a 15-minute signed
   URL for the G-code.
2. Downloads it to `/tmp`, uploads to Moonraker `/server/files/upload` with
   `root=gcodes`, `path=gleeworld`, `print=true`.
3. Marks the job `printing` and remembers it in `STATE_FILE`, so a bridge
   restart mid-print resumes tracking (it also asks GleeWorld for the active
   job on startup).
4. Each poll mirrors Moonraker's `print_stats` onto the job: progress while
   printing, `done` on complete, `failed` on error/cancel. If the job was
   cancelled from the app, the bridge cancels the print.

The bridge only ever moves a job `sending → printing → done | failed`. It
cannot create jobs, read other tenants, or touch anything but its own
printer: the token maps to exactly one `gw_printers` row.

## Running it elsewhere

Set `MOONRAKER_URL=http://<printer-ip>:7125` if Moonraker is reachable from
another machine (stock K2 Plus binds it to localhost; Fluidd's nginx on 4408
proxies it, so `http://<printer-ip>:4408` may work too). Point `STATE_FILE`
and `GLEEWORLD_BRIDGE_ENV` somewhere writable.
