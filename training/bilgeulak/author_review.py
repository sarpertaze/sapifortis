"""Screen RDF author metadata for date review only. No rights are inferred."""
import re

_UNIDENTIFIED = re.compile(
    r"\b(?:anon|anonymous|unknown|unidentified|unnamed|various|multiple authors|"
    r"contributors|collective|traditional|pseudonymous|pseudonym|uncertain|disputed)\b",
    re.IGNORECASE,
)


def assess_authors(agents):
    """Return a status and the latest year only when every death year is known."""
    if not agents:
        return "missing_authors", None
    latest = None
    ambiguous = False
    for agent in agents:
        name = agent.get("name", "").strip()
        if (not any(c.isalpha() for c in name) or _UNIDENTIFIED.search(name)
                or "?" in name or name.casefold() in {"n/a", "none", "null", "n.n."}):
            ambiguous = True
        value = agent.get("death", "").strip()
        if not value:
            return "missing_death_year", None
        if not re.fullmatch(r"[+-]?[0-9]+", value):
            return "invalid_death_year", None
        try:
            year = int(value)
        except ValueError:
            return "invalid_death_year", None
        if year == 0:
            return "invalid_death_year", None
        latest = year if latest is None else max(latest, year)
    if ambiguous:
        return "ambiguous_author", latest
    return ("date_candidate" if latest <= 1955 else "later_death_year"), latest
