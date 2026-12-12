"""Build Invoice Review's Xero extract after the daily 12:00 read (startup.sh runs this every 10 minutes).

Owner, 17 Nov 2026: "read every day at 12:00 so the page opens without loading". Accounts reads the five
organisations' repeating invoices at 12:00 (lib/repeating-raw.ts warmRepeating); this makes the extract file from that
copy and saves it (xero_api.save_export), so the first person to open /compare after 12:00 does not wait.
Read only. Prints a short status, never tokens or secrets.
"""
import sys

from margin_engine import xero_api

# Accounts only checks that the Easy Auth header is there (it is reached only from inside this container).
SCHEDULE_USER = "invoice-review-schedule"

if xero_api.load_saved_export():
    sys.exit(0)  # today's copy is already there
try:
    _, _, counts, at = xero_api.fetch_from_accounts(SCHEDULE_USER)
    print("[compare prebuild] saved:", ", ".join("%s %d" % kv for kv in counts.items()), "read", at, flush=True)
except Exception as e:  # noqa: BLE001 — log and try again in 10 minutes
    print("[compare prebuild] FAILED:", str(e)[:200], flush=True)
    sys.exit(1)
