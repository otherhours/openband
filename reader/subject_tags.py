"""Only fixed public labels can cross the feed-description boundary."""
import json
from pathlib import Path
import re
import unicodedata

CATALOG = json.loads((Path(__file__).parents[1] / "supabase/functions/daymark/subjects.json").read_text())


def normalized(text):
    return " ".join(re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", text).lower()))


ALIASES = {name: [" " + normalized(word) + " " for word in [name, *words]]
           for name, words in CATALOG.items()}


def tags(description):
    if not description:
        return []
    text = " " + normalized(description[:1500]) + " "
    return [name for name, phrases in ALIASES.items() if any(phrase in text for phrase in phrases)][:12]
