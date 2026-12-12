"""Screen translator metadata for further review. No rights determination."""
import re

_TRANSLATION = re.compile(
    r"\b(?:translat(?:ed|ion[s]?|or[s]?|ing)|transl\.\s*by|trans\.\s*by|"
    r"rendered (?:into|in) english|english (?:rendering|version)|"
    r"from (?:the )?(?:original )?(?:french|german|italian|spanish|russian|"
    r"greek|latin|arabic|chinese|japanese|dutch|swedish|norwegian|danish|sanskrit))\b",
    re.IGNORECASE,
)


def assess_translators(agents, title, text_hint):
    """Return a screening status and the latest known nonzero signed death year."""
    if not agents:
        indication = _TRANSLATION.search(" ".join(f"{title} {text_hint}".split()))
        return ("missing_metadata" if indication else "not_listed"), None

    years = []
    missing_name = False
    for agent in agents:
        if not (agent.get("name") or "").strip():
            missing_name = True
        death = (agent.get("death") or "").strip()
        if re.fullmatch(r"[+-]?[0-9]{1,4}", death) and int(death):
            years.append(int(death))
    latest = max(years, default=None)
    if latest is not None and latest > 1955:
        return "later_death", latest
    if missing_name:
        return "missing_metadata", latest
    if len(years) != len(agents):
        return "unknown_death", latest
    return "date_candidate", latest
