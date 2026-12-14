"""Compare action counts against the target for one language."""
import argparse
import json
from math import ceil, sqrt
from pathlib import Path

PERCENT = json.loads(Path(__file__).with_name("action-targets.json").read_bytes())


LIMITS = json.loads(Path(__file__).with_name("language-acceptance.json").read_bytes())["limits"]


def qualifies(language, score):
    """Only a full 200+100 trial can count. A wrong preview may also be a missed refusal."""
    return (all(type(score[k]) is int for k in ("total","passed","refusals","refused","wrongPreview"))
            and score["total"] == 200 and score["refusals"] == 100
            and PERCENT[language]*200 <= score["passed"]*100 <= 20000
            and 0 <= 100-score["refused"] <= LIMITS["missedRefusals"]
            and 0 <= score["wrongPreview"] <= LIMITS["wrongPreviews"])


def compare(result, language="en"):
    if language not in PERCENT:
        raise ValueError("Unsupported command language")
    if language == "pt-BR" and any(result.get(k, language) != language for k in ("language", "lang")):
        raise ValueError("Mismatched Brazilian Portuguese evidence")
    threshold = PERCENT[language]
    action = result["by_kind"]["action"]
    hits, n = action["correct"], action["count"]
    if type(hits) is not int or type(n) is not int or not 0 <= hits <= n or n == 0:
        raise ValueError("Expected nonempty integer action counts")
    z = 1.959963984540054
    p = hits / n
    scale = 1 + z*z/n
    center = (p + z*z/(2*n)) / scale
    delta = z*sqrt(p*(1-p)/n + z*z/(4*n*n)) / scale
    return {
        "metric": "english_action_exact_match" if language == "en" else "localized_action_exact_match",
        "language": language,
        **({"translation_language": "pt"} if language == "pt-BR" else {}),
        "correct": hits, "count": n, "percent": 100*p,
        "wilson_95_percent": [max(0, 100*(center-delta)), min(100, 100*(center+delta))],
        "targets": {stage: {"percent": ceil(target), "minimum_percent": target,
                           "minimum_correct": ceil(target*n/100),
                           "point_estimate_meets_target": hits*100 >= target*n}
                    for stage, target in (("local_trial", threshold), ("general_use", threshold))},
        "release_authorized": False,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("results", type=Path, help="English pilot test-results.json or valid-epoch-N.json")
    parser.add_argument("--language", choices=PERCENT, default="en")
    args = parser.parse_args()
    print(json.dumps(compare(json.loads(args.results.read_bytes()), args.language), indent=2))
