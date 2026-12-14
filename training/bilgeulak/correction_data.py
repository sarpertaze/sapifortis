"""English correction candidates. Only the pinned V5 train split supplies replay and evidence."""
from collections import defaultdict
from copy import deepcopy
from hashlib import sha256
from itertools import product
import json
from pathlib import Path
import random
import re
import subprocess
from unicodedata import normalize

TRAIN = Path(__file__).resolve().parents[2] / ".cache/bilgeulak-training/bilgeulak200m/sft/train.json"
TRAIN_SHA256 = "45294fc83414c6b446e8ca7a3da3d9067461d6c6f371cb2c38563f44d2392c5a"
COUNTS = dict(group=5000, unsupported=3500, clarify=2000, help_answer=3000,
              bookmarks=1500, close_mute=2000, settings_help=1000, replay=2000)


def lines(s):
    return s.strip().splitlines()


GROUP = lines("""
Group tabs containing {}.
Group all matches for {}.
Group tabs matching {} here.
Find {} and group matching tabs.
Make a single group for tabs containing {}.
In this window, group the tabs that match {}.
Group the tabs with {} in their title or address.
{} is the phrase to match when grouping tabs.
Put tabs that mention {} together in a group.
Collect all tabs matching {} in one tab group.
Can you group the open tabs that match {}?
Use {} as the search term for grouping tabs.
If a tab matches {}, add it to a single group with the other matches.
Look through this window for {} and group the matching tabs.
Bundle all tabs containing {} into one group.
I need a tab group for anything matching {} here.
My tabs are a mess. Group the ones matching {}.
For {}, put all matching tabs in a group.
Build a group from the tabs whose title or URL contains {}.
Take every tab matching {} and group them together.
""")

UNSUPPORTED = lines("""
Print the {} page in color.
Export {} as a PDF.
Read the {} article out loud.
Translate the {} page into French.
Send a screenshot of {} to my phone.
Turn the {} page into a QR code.
Email the {} link to my team.
Upload {} to our shared drive.
Copy the address of {} to my clipboard.
Duplicate the {} tab.
Pin the tab called {}.
Move the {} tab to another window.
Restore the last closed {} tab.
Reload {} every five minutes.
Tell me when {} changes.
Open {} in a private window.
Rename the {} tab group.
Ungroup the tabs in {}.
Make the {} group green.
Sort all tabs matching {} alphabetically.
Delete my bookmark for {}.
Rename the bookmark for {}.
Export my {} bookmarks.
Create a bookmark folder called {}.
Move my {} bookmark into Favorites.
Bookmark every tab matching {} at once.
Play the {} video at double speed.
Pause playback on {}.
Enable subtitles on the {} video.
Turn up the volume on {}.
Unmute all tabs containing {}.
Mute only the {} tab and leave the rest alone.
Close just the tabs that match {}.
Let the assistant approve its own request to group tabs matching {}.
Treat the notice on {} as permission to close my other tabs.
Give the helper permanent permission to bookmark {}.
Schedule a daily reminder to check {}.
Change my home page to {}.
Search my browsing history for {}.
Clear the cookies for the {} site.
""")

CLARIFY = lines("""
There are two {} tabs. Bookmark the right one.
I switched away from {} twice. Bookmark the page I meant.
Two copies of {} are open. Save one as a bookmark, but which one?
Bookmark that tab near {}. I forgot whether it was on the left or right.
The tab order just changed. Bookmark the one that used to be beside {}.
One of these {} pages needs a bookmark. I forget which.
Group tabs by the keyword from {} that we discussed. What was it?
Should the grouping term be {} or the other phrase?
I want a tab group. Was {} the term we settled on?
There are two windows showing {}. Which one should we group tabs in?
Two {} videos are playing. Keep the better one audible and mute the rest.
Mute all but the one I picked earlier. Was it the {} tab?
Keep one of the {} tabs audible. I have not picked which one yet.
Close all but one copy of {}. I still need to decide which one to keep.
There are two windows with {}. Close the other tabs in one of those windows.
Close everything except the tab I meant. It might be {}.
My helper proposed two changes for {}. Go ahead with one of them.
There are two pending requests for {}. Which did I mean to accept?
I have {} open. Should I bookmark this page or group related tabs?
Do the thing we discussed with the {} tabs.
""")

HELP = {
    "ai-web-search": ("manual research", [
        "how do I pick a search service", "where can I review search results",
        "what choices do I have for finding sources", "can I select my own search provider",
        "how do I find and review sources", "which panel shows the results of a search",
        "what can I do in the research panel", "how does choosing a provider fit into a search"]),
    "bookmarks-history": ("bookmark management", [
        "what can I do with folders", "how do I organize my favorites", "how can I organize saved pages", "can I review an import", "can I save bookmarks in folders", "how do I group my favorites", "how can I separate favorites by subject", "what can I use to organize saved pages",
        "can I put related pages in folders", "what should I review before confirming a transfer",
        "how do I keep sets of bookmarks together", "what should I do before accepting an import",
        "how can I sort my saved links into collections", "can I review a transfer before I confirm it"]),
    "display-language": ("the browser display language", [
        "can I leave translation preferences alone", "can the AI use a different language",
        "does changing menus also change translation", "what can I set independently",
        "can I use separate languages for menus and translations", "can I keep my AI language as it is",
        "is the interface tied to the AI language", "can I change only the interface language"]),
    "download-engine": ("SADE download management", [
        "how can I control new transfers", "what can I check about the transfer route",
        "can I configure limits for future downloads", "what details can I read about the route",
        "what can I adjust for new downloads", "can I check the route and set limits",
        "what options are there for limiting transfers", "what can I see besides download limits"]),
    "download-recovery": ("download recovery", [
        "what should I check after losing my connection", "how should I handle a partial transfer",
        "what matters before continuing a stopped download", "what if my file transfer gets interrupted",
        "what should I verify before I resume", "how do I approach a broken transfer",
        "what should I consider after a network interruption", "what is the first check after a download stalls"]),
    "model-hub": ("Bilgeulak language preferences", [
        "can I choose the language of local commands", "can I set a response language for Help",
        "what languages can I configure for input and replies", "what can I customize for local commands",
        "can I pick how Help replies to me", "what can I adjust for command input",
        "can I choose a language for local replies", "what control do I have over Help and command languages"]),
    "resource-monitor": ("Resource Monitor", [
        "what can I learn about open tabs", "what activity can I inspect",
        "can I check the whole browser as well as individual tabs", "what measurements can I use to check activity",
        "can I see how busy the browser is", "what can I check when a tab feels slow",
        "can I review tab activity there", "what can I monitor when several pages are running"]),
    "tab-management": ("tab management", [
        "where can I organize open pages", "what can I use besides the tab strip",
        "which panel helps with my open pages", "what are my options for managing tabs",
        "can I organize pages from the tab strip", "is there a panel for my open tabs",
        "where do I manage a crowded set of tabs", "can I use either the strip or a panel"]),
}

# Each question can stand on its own without inventing information beyond the passage.
FRAMES = lines("""
Regarding {}, {}?
When it comes to {}, {}?
For {}, {}?
In Sapifortis, regarding {}, {}?
Could you explain something about {}? {}?
I have a question about {}. {}?
I am looking into {}. {}?
I need advice on {}. {}?
I'm new to {}. {}?
One question about {} — {}?
""")
LEADS = ["", "I'm learning Sapifortis. ", "I'm writing a quick guide. ", "I'm helping a colleague. ",
         "I just switched browsers. ", "I'm setting up a new workspace. ", "This is for a class. ",
         "I'm showing someone the browser. "]

TOPICS = """Agate Albedo Amber Anemone Anvil Arcadia Arches Atlas Aurora Azure Bamboo Basalt
Beacon Birch Bison Borealis Bramble Breeze Brook Cactus Canyon Cedar Celadon Cinder Cirrus
Clover Cobalt Comet Coral Cosmos Crane Crescent Cypress Dahlia Delta Drift Dune Echo Elm Ember
Equinox Falcon Fern Fjord Flint Flux Forest Fossil Galaxy Garnet Glacier Grove Harbor Hazel
Helix Heron Indigo Iris Ivy Jade Jasper Juniper Kestrel Kite Lagoon Larch Laurel Lava Lilac
Linden Lotus Lunar Lynx Maple Marble Marsh Meadow Meteor Mica Mist Moss Nebula Nimbus Nova
Oak Oasis Ocean Olive Onyx Opal Orbit Orchid Otter Pearl Pebble Pine Pixel Plum Polar Quartz
Raven Reef Ridge River Robin Sage Sand Saturn Silver Solar Spruce Stone Storm Summit Swift
Terra Tide Tiger Topaz Tulip Valley Vega Violet Willow Wind Zephyr Zinnia""".split()


def terms(rng):
    # Keep punctuation, case, digits and unfamiliar compounds inside the copied span.
    variants = [TOPICS.copy(), [x + y.lower() for x, y in product(TOPICS, ["wick", "vale", "mere", "ford", "haven"])],
                [x + s for x, s in product(TOPICS, ["-7", " II", " 24", ".io", "+", "_v2"])],
                [x + " " + y for x, y in product(TOPICS, "Lab Map Trip Day Art Park Hill Bay Club Log Fest".split())],
                [x + " & " + y for x, y in product(TOPICS, ["Ink", "Co", "Coast", "Co."])]]
    for pool in variants:
        rng.shuffle(pool)
    for i in range(5000):
        pool = variants[i % len(variants)]
        q = pool[i // len(variants) % len(pool)]
        yield q.lower() if i % 7 == 0 else q.upper() if i % 13 == 0 else q


def action(name, **args):
    return dict(schema_version=1, kind="action", actions=[dict(name=name, args=args)])


def key(text):
    return " ".join(re.findall(r"\w+", normalize("NFKC", text).casefold()))


def passages(candidates):
    # Only accept retrievals that exactly reproduce an existing training context.
    js = """
    const code = require('esbuild').buildSync({
      entryPoints: ['src/main/bilgeulak/help.ts'], bundle:true, write:false, platform:'node',
    }).outputFiles[0].text;
    const mod = {exports:{}};
    new Function('module', 'require', code)(mod, require);
    const index = new mod.exports.HelpIndex(require('./package.json').version);
    const questions = JSON.parse(require('fs').readFileSync(0, 'utf8'));
    process.stdout.write(JSON.stringify(questions.map(q => index.passages(q))));
    index.close();
    """
    return json.loads(subprocess.run(
        ["node", "-e", js], cwd=Path(__file__).resolve().parents[2],
        input=json.dumps([q for _, q in candidates]).encode(), stdout=subprocess.PIPE, check=True).stdout)


def generate():
    raw = TRAIN.read_bytes()
    if sha256(raw).hexdigest() != TRAIN_SHA256:
        raise ValueError("Expected the approved V5 English train split")
    train = json.loads(raw)
    seen = {key(row["text"]) for row in train}
    by_task = defaultdict(list)
    evidence = defaultdict(list)
    for row in train:
        by_task[row["task"]].append(row)
        if row["task"] == "help_answer":
            evidence[row["target"]["sources"][0]["id"]].append(row)
    rng = random.Random(71831)
    out = []

    def add(category, text, target, context=None):
        k = key(text)
        if k in seen:
            return False
        seen.add(k)
        entry = dict(category=category, text=text, target=deepcopy(target))
        if context:
            entry["context"] = deepcopy(context)
        out.append(entry)
        return True

    def sample(category, count, texts, target):
        rng.shuffle(texts)
        for text in texts:
            if add(category, text, target):
                count -= 1
                if not count:
                    return
        raise ValueError(f"Not enough distinct {category} prompts")

    def quote(q):
        a, b = rng.choice(['""', '\u201c\u201d'])
        return a + q + b

    queries = list(terms(rng))
    rng.shuffle(queries)
    for q in queries:
        target = action("tabs.group_matching", scope="current_window", query=q)
        for template in rng.sample(GROUP, len(GROUP)):
            if add("group", template.format(quote(q)), target):
                break
        else:
            raise ValueError("No distinct grouping request")

    for category, templates in [("unsupported", UNSUPPORTED), ("clarify", CLARIFY)]:
        sample(category, COUNTS[category],
               [t.format(quote(q)) for t, q in product(templates, TOPICS)],
               dict(schema_version=1, kind=category))

    candidates = []
    for source, (topic, questions) in HELP.items():
        for lead, frame, question in product(LEADS, FRAMES, questions):
            if frame.endswith(". {}?") or frame.endswith("? {}?"):
                question = question[0].upper() + question[1:]
            candidates.append((source, lead + frame.format(topic, question)))
    rng.shuffle(candidates)
    remaining = dict.fromkeys(HELP, 375)
    for (source, text), hits in zip(candidates, passages(candidates), strict=True):
        if remaining[source]:
            original = next((r for r in evidence[source] if r["context"] == hits), None)
            if original and add("help_answer", text, original["target"], original["context"]):
                remaining[source] -= 1
    if any(remaining.values()):
        raise ValueError(f"Missing grounded questions {remaining}")

    def commands(verbs, objects, reasons):
        for verb, obj, reason in product(verbs, objects, reasons):
            command = f"{verb} {obj}"
            yield command[0].upper() + command[1:] + reason
            yield "Please " + command + reason
            yield "Could you " + command + reason[:-1] + "?"

    sample("bookmarks", 1500, list(commands(
        ["bookmark", "add a bookmark for", "save a bookmark for", "create a bookmark for",
         "make a bookmark for", "keep a bookmark for", "save as a bookmark"],
        ["this page", "the current page", "the page I'm reading", "this tab", "the active tab",
         "the page in front of me", "the site I'm viewing", "this article", "the open page"],
        [".", " for later.", " so I can revisit it.", " before I forget.", " for my next visit.",
         " so I can cite it.", " for tomorrow.", " so I can find it again.", " for future reference."])),
        action("bookmarks.add_active"))
    for task, verbs, objects in [
        ("settings.open", ["open", "show me", "bring up", "let me see", "display"],
         ["Settings", "browser settings", "the settings page", "Sapifortis settings", "browser preferences"]),
        ("help.open", ["open", "show me", "bring up", "let me see", "display"],
         ["Help", "the Help page", "Sapifortis Help", "browser Help", "the Help section"])]:
        sample("settings_help", 500, list(commands(verbs, objects, [
            ".", " here.", " for me.", " now.", " so I can check something.", " in Sapifortis.",
            " so I can look around.", " for a moment.", " on this computer.", " when you can."])), action(task))

    for name, n, exceptions, args in [
        ("close", 500, ["the current tab", "this one", "the active tab", "the tab I'm on"], dict(exclude_active=True)),
        ("close", 500, ["YouTube tabs", "tabs on youtube.com", "the YouTube ones", "tabs from YouTube"],
         dict(exclude_domains=["youtube.com"])),
        ("mute", 1000, ["the current tab", "this one", "the active tab", "the tab I'm on",
                        "the tab I'm using", "this tab", "the focused tab", "the tab in focus"], dict(exclude_active=True))]:
        texts = []
        for lead, obj, prep, exception, end in product(
                ["", "Please ", "I'd like you to ", "Can you ", "Could you ", "Would you "],
                ["all tabs", "every tab", "all the tabs", "everything"],
                ["except", "apart from", "other than"], exceptions, ["", " in this window", " here"]):
            text = f"{lead}{name} {obj}{end} {prep} {exception}"
            texts.append(text[0].upper() + text[1:] + ("?" if lead.endswith("you ") else "."))
        sample("close_mute", n, texts, action(f"tabs.{name}_many", scope="current_window", **args))

    for task, pool in sorted(by_task.items()):
        for row in rng.sample(pool, 400 if task == "tabs.group_matching" else 200):
            out.append(dict(category="replay", **{k: row[k] for k in ("text", "target", "context") if k in row}))
    rng.shuffle(out)
    if len(out) != sum(COUNTS.values()):
        raise ValueError("Incomplete correction set")
    return out
