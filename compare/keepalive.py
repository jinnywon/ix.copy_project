"""Keep the Xero connection alive (startup.sh runs this every 12 hours).

Xero drops an OAuth connection whose refresh token is not used for 60 days. This refreshes it once a day even when
nobody opens Invoice Review. Prints a short status only — never tokens or secrets.
"""
import sys

from margin_engine.xero_api import TokenStore, config, keep_alive

try:
    print("[compare keepalive]", keep_alive(config(), TokenStore()), flush=True)
except Exception as e:  # noqa: BLE001 — log and carry on; the next run tries again
    print("[compare keepalive] FAILED — reconnect Xero on /compare if this repeats:", str(e)[:200], flush=True)
    sys.exit(1)
