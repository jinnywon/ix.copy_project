"""SOR authorization. Only the local launcher or the authenticated ix gateway supplies identity."""
import hmac
import json
import re
from dataclasses import dataclass
from urllib.parse import urlsplit

TEAMS = ("S1", "S2", "S3", "S4", "S5")
PROFILES = (*TEAMS, "admin", "viewer")


@dataclass(frozen=True)
class User:
    email: str
    writable: tuple
    admin: bool
    preview: bool

    def public(self):
        return dict(email=self.email, writable=self.writable, admin=self.admin, preview=self.preview)


def address(value, domain):
    if not isinstance(value, str):
        return ""
    email = value.strip().lower()
    if not re.fullmatch(r"[a-z0-9._%+'-]+@" + re.escape(domain), email):
        return ""
    return email


class Policy:
    """SOR_TEAM_MEMBERS is a JSON object of group names (S1..S5, admin) to email arrays."""

    def __init__(self, domain, groups, *, profile=None, secret=None, origin=None):
        self.domain = domain.strip().lower()
        self.profile = profile
        self.secret = secret
        self.origin = origin
        if not self.domain or not isinstance(groups, dict):
            raise ValueError("Configure SOR_USER_DOMAIN and SOR_TEAM_MEMBERS.")
        self.members = {}
        for group, emails in groups.items():
            if group not in (*TEAMS, "admin") or not isinstance(emails, list):
                raise ValueError("Invalid SOR permission group.")
            for value in emails:
                email = address(value, self.domain)
                if not email:
                    raise ValueError("Invalid SOR member address.")
                self.members.setdefault(email, set()).add(group)

    @classmethod
    def local(cls, profile):
        if profile not in PROFILES:
            raise ValueError("Unknown local SOR profile.")
        # A fixed process identity, never a browser-controlled switch or a live account.
        groups = {name: [name.lower() + "@example.invalid"] for name in (*TEAMS, "admin")}
        return cls("example.invalid", groups, profile=profile)

    @classmethod
    def from_environment(cls, env, profile):
        if env.get("IX_SOR_ENABLED") == "1" or env.get("WEBSITE_SITE_NAME"):
            if profile or env.get("IX_SOR_PREVIEW") == "1" or env.get("IX_SOR_ENABLED") != "1":
                raise ValueError("Hosted SOR cannot use a local preview profile.")
            secret = env.get("SOR_IX_SECRET", "")
            origin = env.get("SOR_IX_ORIGIN", "").rstrip("/")
            url = urlsplit(origin)
            if (not re.fullmatch(r"[!-~]{32,}", secret) or url.scheme != "https" or not url.hostname
                    or url.username or origin != "https://" + url.netloc):
                raise ValueError("Configure SOR_IX_SECRET and an HTTPS SOR_IX_ORIGIN.")
            return cls(env.get("SOR_USER_DOMAIN", ""), json.loads(env.get("SOR_TEAM_MEMBERS", "{}")),
                       secret=secret, origin=origin)
        return cls.local(profile or "viewer")

    def user(self, headers):
        if self.profile:
            email = self.profile.lower() + "@example.invalid"
        else:
            key = headers.get_all("X-Ix-Sor-Key", [])
            names = headers.get_all("X-Ix-Sor-User", [])
            if (not self.secret or len(key) != 1 or len(names) != 1 or not key[0].isascii()
                    or not hmac.compare_digest(key[0], self.secret)):
                return None
            email = address(names[0], self.domain)
            if not email:
                return None
        groups = self.members.get(email, ())
        admin = "admin" in groups
        return User(email, TEAMS if admin else tuple(t for t in TEAMS if t in groups),
                    admin, bool(self.profile))


def mailbox_view(inbox, user):
    """Keep team counts and register information visible without sharing original mail."""
    for group in ("items", "sources", "dismissed"):
        for entry in inbox[group]:
            if entry["team"] not in user.writable:
                entry.update(subject=entry["site"] or "다른 팀 메일", link="")
                if group == "items":
                    entry.update(body="", matches=[], candidate=None, reasons=["담당 팀에서 처리할 메일입니다."])
                    entry["draft"]["description"] = ""
    return inbox
