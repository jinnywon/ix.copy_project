"""Quote register choices. Sub managers are job labels, not ix login identities."""
import re


SUB_MANAGERS = {
    "S1": ["Jeff", "Jimmy", "Ad-hoc contractor", "Others"],
    "S2": ["Taylor", "Jay", "AD HOC"],
    "S3": ["Jake", "Ad-hoc", "Other"],
    "S4": ["Injae", "Jimmy", "Justin", "Sunny", "Jay", "Paul", "Justin & Jimmy",
           "Jack", "Bongju", "Ad-hoc contractors", "Other"],
    "S5": ["Jayden", "Jake", "Ad-hoc", "Other"],
}

COMBINED = "Cleaning & Gardening"
SERVICES = ["Cleaning", "Gardening", COMBINED, "Handyman", "Hard rubbish", "Tree services"]
OPTIONS = {
    team: {"manager": names, "service": [s for s in SERVICES if team != "S2" or s != COMBINED]}
    for team, names in SUB_MANAGERS.items()
}


def canonical_service(value):
    """The spreadsheet, older registers and draft readers use different combined labels."""
    value = value.strip()
    if re.fullmatch(r"both|cleaning\s*(?:[+&]|and)\s*gardening", value, re.I):
        return COMBINED
    return next((s for s in SERVICES if s.casefold() == value.casefold()), value)
