import datetime

from margin_engine import xero_api


def test_saved_export_round_trip_and_age(tmp_path, monkeypatch):
    monkeypatch.setenv("XERO_DATA_DIR", str(tmp_path))
    now = datetime.datetime.now(datetime.timezone.utc).isoformat()
    xero_api.save_export(b"xlsx-bytes", "export.xlsx", {"SOR": 1, "TF": 2, "TCCS": 3, "TPM": 4, "TC": 5}, now)
    got = xero_api.load_saved_export()
    assert got == (b"xlsx-bytes", "export.xlsx", {"SOR": 1, "TF": 2, "TCCS": 3, "TPM": 4, "TC": 5}, now)
    # older than the keep window: not used
    old = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=3)).isoformat()
    xero_api.save_export(b"old", "old.xlsx", {}, old)
    assert xero_api.load_saved_export() is None
    assert xero_api.load_saved_export(max_age_sec=4 * 3600)[0] == b"old"


def test_missing_file_is_none(tmp_path, monkeypatch):
    monkeypatch.setenv("XERO_DATA_DIR", str(tmp_path))
    assert xero_api.load_saved_export() is None


def _syd(y, m, d, h, mi=0):
    from zoneinfo import ZoneInfo
    return datetime.datetime(y, m, d, h, mi, tzinfo=ZoneInfo("Australia/Sydney")).astimezone(datetime.timezone.utc)


def test_kept_until_next_noon(tmp_path, monkeypatch):
    # read every day at 12:00 Sydney; the copy is used until the next 12:00 (owner, 17 Nov 2026)
    monkeypatch.setenv("XERO_DATA_DIR", str(tmp_path))
    five = {"SOR": 1, "TF": 2, "TCCS": 3, "TPM": 4, "TC": 5}
    xero_api.save_export(b"x", "x.xlsx", five, _syd(2026, 11, 17, 12, 3).isoformat())
    assert xero_api.load_saved_export(now=_syd(2026, 11, 18, 11, 59))[0] == b"x"      # next morning: still used
    assert xero_api.load_saved_export(now=_syd(2026, 11, 18, 12, 1)) is None          # after next noon: read again
    assert xero_api.last_review_slot(_syd(2026, 11, 22, 9)) == _syd(2026, 11, 21, 12)  # weekends too
    # an old four-organisation copy (no TC) is not used
    xero_api.save_export(b"four", "f.xlsx", {"SOR": 1, "TF": 2, "TCCS": 3, "TPM": 4}, _syd(2026, 11, 17, 12, 3).isoformat())
    assert xero_api.load_saved_export(now=_syd(2026, 11, 17, 13)) is None
