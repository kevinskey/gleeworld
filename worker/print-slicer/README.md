# Print slicer worker

Turns a queued Print Studio job into G-code. It polls `gw_print_jobs` for
`status = 'queued'`, downloads the design's 3MF from the `print-studio`
bucket, runs OrcaSlicer's headless CLI with the vendor profile for the job's
printer, material and quality, uploads the result as
`<tenant_id>/jobs/<job_id>/print.gcode`, and sets the job to `sliced`. The
bridge on the printer (`worker/print-bridge`) picks it up from there.

Runs on a droplet (same pattern as `worker/video-transcoder`). Nothing here
touches the printer.

## One-time droplet setup

```bash
# 1. Node 20+ and the worker
sudo mkdir -p /opt/gleeworld-print-slicer
sudo rsync -a worker/print-slicer/ /opt/gleeworld-print-slicer/
cd /opt/gleeworld-print-slicer && sudo npm ci --omit=dev

# 2. OrcaSlicer (Linux AppImage, extracted so no FUSE is needed).
#    Pick the current Ubuntu AppImage from https://github.com/OrcaSlicer/OrcaSlicer/releases
sudo apt-get install -y libgtk-3-0 libwebkit2gtk-4.1-0 libgstreamer1.0-0 \
  libgstreamer-plugins-base1.0-0 libegl1 libgl1 libosmesa6 xvfb
sudo mkdir -p /opt/orcaslicer && cd /opt/orcaslicer
sudo curl -L -o OrcaSlicer.AppImage "<AppImage URL from the releases page>"
sudo chmod +x OrcaSlicer.AppImage && sudo ./OrcaSlicer.AppImage --appimage-extract >/dev/null
ls squashfs-root/usr/share/OrcaSlicer/profiles/Creality/machine | grep "K2 Plus"   # profiles present

# 3. Environment + service
sudo cp /opt/gleeworld-print-slicer/env.example /etc/gleeworld-print-slicer.env
sudo chmod 600 /etc/gleeworld-print-slicer.env && sudo nano /etc/gleeworld-print-slicer.env
sudo cp /opt/gleeworld-print-slicer/gleeworld-print-slicer.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now gleeworld-print-slicer
journalctl -u gleeworld-print-slicer -f
```

Try one slice by hand before trusting the service. Export a design from
Print Studio, download its `model.3mf`, then:

```bash
P=/opt/orcaslicer/squashfs-root/usr/share/OrcaSlicer/profiles/Creality
/opt/orcaslicer/squashfs-root/AppRun \
  --load-settings "$P/machine/Creality K2 Plus 0.4 nozzle.json;$P/process/0.20mm Standard @Creality K2 Plus 0.4 nozzle.json" \
  --load-filaments "$P/filament/CR-PLA @K2 Plus-all.json" \
  --arrange 1 --orient 1 --slice 1 --outputdir /tmp/slice-test model.3mf
head -30 /tmp/slice-test/plate_1.gcode     # printer model + temps look right?
```

If OrcaSlicer complains about a display, set `ORCA_PREFIX=xvfb-run -a` in the
env file; the same prefix works for the manual test.

## How jobs map to profiles

| Job field | OrcaSlicer profile (resources/profiles/Creality) |
|---|---|
| printer model `Creality K2 Plus Combo` / `K2 Plus` | machine `Creality K2 Plus 0.4 nozzle` |
| quality draft / standard / fine / strong | process `0.24mm Draft` / `0.20mm Standard` / `0.12mm Detail` / `0.20mm Strength` |
| material PLA / PLA Matte / PETG / ABS | filament `CR-PLA` / `CR-PLA Matte` / `CR-PETG` / `CR-ABS` `@K2 Plus-all` |
| infill %, supports | an overrides JSON loaded after the process profile |
| copies | the model is passed N times and auto-arranged on one plate |

Every combination above was checked against OrcaSlicer 2.3.x's profile files.
Machines without a `Strength` process fall back to `Standard`.

## Deploying updates

```bash
rsync -a worker/print-slicer/ root@<droplet>:/opt/gleeworld-print-slicer/ \
  && ssh root@<droplet> 'cd /opt/gleeworld-print-slicer && npm run check && systemctl restart gleeworld-print-slicer'
```
