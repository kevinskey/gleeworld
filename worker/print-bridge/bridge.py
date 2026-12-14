#!/usr/bin/env python3
"""GleeWorld print bridge.

Runs ON the printer (a rooted Creality K2 Plus) or any machine on the same LAN.
It is the only thing that can reach the printer, because the printer sits on a
home network that GleeWorld's servers cannot open a connection to. So the
direction is inverted: this script polls GleeWorld, pulls sliced G-code down,
hands it to Moonraker, and reports progress back.

Standard library only: the printer's Python has no pip.

Flow, once every POLL_SECONDS:
  1. Read printer state from Moonraker and send a heartbeat.
  2. If a job is active, mirror Moonraker's print_stats onto it
     (printing / done / failed) and honour a cancel from the app.
  3. If idle, claim the next sliced job for this printer, download its
     G-code, upload it to Moonraker with print=true, and mark it printing.

Configuration: environment variables, or KEY=VALUE lines in the file named by
GLEEWORLD_BRIDGE_ENV (default /mnt/UDISK/gleeworld-bridge.env).

  GLEEWORLD_BRIDGE_URL   https://supabase.gleeworld.org/functions/v1/print-bridge
  GLEEWORLD_ANON_KEY     the public anon/publishable key (Kong wants it as apikey)
  PRINTER_TOKEN          the token GleeWorld showed once when the printer was added
  MOONRAKER_URL          http://127.0.0.1:7125
  GCODE_SUBDIR           gleeworld          (folder inside Moonraker's gcodes root)
  POLL_SECONDS           10
  STATE_FILE             /mnt/UDISK/gleeworld-bridge.state.json
"""

import json
import os
import sys
import time
import uuid
import urllib.error
import urllib.request

VERSION = "0.1.0"


# ----------------------------------------------------------------- config

def load_env_file(path):
    if not path or not os.path.exists(path):
        return
    with open(path) as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            os.environ.setdefault(key, value)


load_env_file(os.environ.get("GLEEWORLD_BRIDGE_ENV", "/mnt/UDISK/gleeworld-bridge.env"))

BRIDGE_URL = os.environ.get("GLEEWORLD_BRIDGE_URL", "").rstrip("/")
ANON_KEY = os.environ.get("GLEEWORLD_ANON_KEY", "")
PRINTER_TOKEN = os.environ.get("PRINTER_TOKEN", "")
MOONRAKER_URL = os.environ.get("MOONRAKER_URL", "http://127.0.0.1:7125").rstrip("/")
GCODE_SUBDIR = os.environ.get("GCODE_SUBDIR", "gleeworld").strip("/")
POLL_SECONDS = float(os.environ.get("POLL_SECONDS", "10"))
STATE_FILE = os.environ.get("STATE_FILE", "/mnt/UDISK/gleeworld-bridge.state.json")
HTTP_TIMEOUT = 30


def log(msg):
    sys.stdout.write("[bridge %s] %s\n" % (time.strftime("%H:%M:%S"), msg))
    sys.stdout.flush()


# ------------------------------------------------------------- http utils

def http_json(method, url, body=None, headers=None, timeout=HTTP_TIMEOUT):
    data = None
    hdrs = {"Accept": "application/json"}
    if headers:
        hdrs.update(headers)
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        return json.loads(raw.decode("utf-8")) if raw else {}


def gw(action, **fields):
    """Call the GleeWorld print-bridge function with the printer token."""
    if not BRIDGE_URL or not PRINTER_TOKEN:
        raise RuntimeError("GLEEWORLD_BRIDGE_URL and PRINTER_TOKEN must be set")
    headers = {"x-printer-token": PRINTER_TOKEN, "x-bridge-version": VERSION}
    if ANON_KEY:
        headers["apikey"] = ANON_KEY
    payload = {"action": action}
    payload.update(fields)
    try:
        return http_json("POST", BRIDGE_URL, payload, headers)
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", "replace")[:300]
        raise RuntimeError("gleeworld %s -> HTTP %s %s" % (action, err.code, detail))


def moonraker_get(path):
    return http_json("GET", MOONRAKER_URL + path)


def moonraker_post(path, body=None):
    return http_json("POST", MOONRAKER_URL + path, body if body is not None else {})


def moonraker_upload(local_path, filename, start_print):
    """POST /server/files/upload as multipart/form-data, built by hand."""
    boundary = "----gleeworld" + uuid.uuid4().hex
    with open(local_path, "rb") as fh:
        content = fh.read()

    def field(name, value):
        return (
            "--%s\r\nContent-Disposition: form-data; name=\"%s\"\r\n\r\n%s\r\n"
            % (boundary, name, value)
        ).encode("utf-8")

    parts = [field("root", "gcodes")]
    if GCODE_SUBDIR:
        parts.append(field("path", GCODE_SUBDIR))
    parts.append(field("print", "true" if start_print else "false"))
    parts.append(
        (
            "--%s\r\nContent-Disposition: form-data; name=\"file\"; filename=\"%s\"\r\n"
            "Content-Type: text/x.gcode\r\n\r\n" % (boundary, filename)
        ).encode("utf-8")
    )
    parts.append(content)
    parts.append(("\r\n--%s--\r\n" % boundary).encode("utf-8"))
    body = b"".join(parts)

    req = urllib.request.Request(
        MOONRAKER_URL + "/server/files/upload",
        data=body,
        method="POST",
        headers={
            "Content-Type": "multipart/form-data; boundary=" + boundary,
            "Content-Length": str(len(body)),
        },
    )
    with urllib.request.urlopen(req, timeout=300) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download(url, dest):
    req = urllib.request.Request(url)
    with urllib.request.urlopen(req, timeout=600) as resp, open(dest, "wb") as out:
        while True:
            chunk = resp.read(1 << 16)
            if not chunk:
                break
            out.write(chunk)


# ------------------------------------------------------------------ state

def read_state():
    try:
        with open(STATE_FILE) as fh:
            return json.load(fh)
    except Exception:
        return {}


def write_state(state):
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(state, fh)
    os.replace(tmp, STATE_FILE)


# ---------------------------------------------------------------- printer

def printer_snapshot():
    """Summarise Moonraker state. Returns (status, state_dict)."""
    try:
        q = moonraker_get(
            "/printer/objects/query?print_stats&display_status&virtual_sdcard"
            "&extruder&heater_bed&webhooks"
        )["result"]["status"]
    except Exception as err:
        return "offline", {"error": str(err)[:200]}

    ps = q.get("print_stats", {})
    klippy = q.get("webhooks", {}).get("state", "ready")
    raw = ps.get("state", "standby")
    if klippy != "ready":
        status = "error"
    elif raw == "printing":
        status = "printing"
    elif raw == "paused":
        status = "paused"
    elif raw == "error":
        status = "error"
    else:
        status = "idle"
    state = {
        "klippy": klippy,
        "print_state": raw,
        "filename": ps.get("filename"),
        "progress": q.get("display_status", {}).get("progress"),
        "print_duration": ps.get("print_duration"),
        "nozzle_temp": q.get("extruder", {}).get("temperature"),
        "bed_temp": q.get("heater_bed", {}).get("temperature"),
        "message": ps.get("message"),
    }
    return status, state


def sync_active_job(state, status, snap):
    """Mirror Moonraker onto the active job. Returns True while still active."""
    job = state.get("active_job")
    if not job:
        return False
    our_file = job.get("printer_file") or ""
    mr_file = snap.get("filename") or ""
    same_file = mr_file.endswith(os.path.basename(our_file)) if our_file else False
    raw = snap.get("print_state")
    progress = snap.get("progress") or 0.0

    if raw in ("printing", "paused") and same_file:
        res = gw("update", job_id=job["id"], status="printing", progress=round(progress * 100, 1))
        if res.get("job", {}).get("status") == "cancelled":
            log("job %s cancelled from the app; cancelling print" % job["id"])
            try:
                moonraker_post("/printer/print/cancel")
            except Exception as err:
                log("cancel failed: %s" % err)
            state.pop("active_job", None)
            write_state(state)
            return False
        return True

    if raw == "complete" and same_file:
        gw("update", job_id=job["id"], status="done", progress=100)
        log("job %s finished" % job["id"])
    elif raw in ("error", "cancelled") and same_file:
        gw("update", job_id=job["id"], status="failed",
           error_message=(snap.get("message") or "Print %s on the printer" % raw)[:500])
        log("job %s ended with %s" % (job["id"], raw))
    elif status == "offline":
        return True  # keep waiting; Klipper may be restarting
    elif raw == "standby" and not same_file and job.get("started_at", 0) + 120 > time.time():
        return True  # print has not begun yet; give Moonraker a moment
    else:
        gw("update", job_id=job["id"], status="failed",
           error_message="Printer stopped reporting this file (state %s)" % raw)
        log("job %s lost (state %s, file %r)" % (job["id"], raw, mr_file))
    state.pop("active_job", None)
    write_state(state)
    return False


def start_next_job(state):
    res = gw("claim")
    job = res.get("job")
    if not job:
        return
    log("claimed job %s (%s)" % (job["id"], job.get("title")))
    tmp = "/tmp/gleeworld-%s.gcode" % job["id"]
    try:
        download(job["gcode_url"], tmp)
        filename = job.get("filename") or ("%s.gcode" % job["id"])
        moonraker_upload(tmp, filename, start_print=True)
        printer_file = (GCODE_SUBDIR + "/" if GCODE_SUBDIR else "") + filename
        gw("update", job_id=job["id"], status="printing", progress=0, printer_file=printer_file)
        state["active_job"] = {"id": job["id"], "printer_file": printer_file, "started_at": time.time()}
        write_state(state)
        log("started %s on the printer" % printer_file)
    except Exception as err:
        log("failed to start job %s: %s" % (job["id"], err))
        try:
            gw("update", job_id=job["id"], status="failed", error_message=str(err)[:500])
        except Exception as err2:
            log("could not report failure: %s" % err2)
    finally:
        try:
            os.remove(tmp)
        except OSError:
            pass


def recover_active(state):
    """After a restart, ask the server which job it thinks we are running."""
    if state.get("active_job"):
        return
    try:
        res = gw("active")
    except Exception as err:
        log("recover: %s" % err)
        return
    job = res.get("job")
    if job and job.get("printer_file"):
        state["active_job"] = {"id": job["id"], "printer_file": job["printer_file"], "started_at": 0}
        write_state(state)
        log("recovered active job %s" % job["id"])


# ------------------------------------------------------------------- main

def main():
    log("gleeworld print bridge %s; moonraker=%s" % (VERSION, MOONRAKER_URL))
    state = read_state()
    recover_active(state)
    while True:
        try:
            status, snap = printer_snapshot()
            gw("heartbeat", status=status, state=snap)
            busy = sync_active_job(state, status, snap)
            if not busy and status == "idle":
                start_next_job(state)
        except Exception as err:
            log("loop error: %s" % err)
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
