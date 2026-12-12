"""Offline English practice cases. Run with the project's CPU Python, from any directory."""
from collections import Counter, defaultdict
from hashlib import sha256
import json
import os
from pathlib import Path
import random
import subprocess

os.environ["RAYON_NUM_THREADS"] = "8"
from tokenizers import Tokenizer
from review_selection import fresh, candidate_rows, inputs
from export import ROOT, digest, write
from dataset import normalize
from model import compact

SOURCE = "browser-prose"
DEST = ROOT / ".cache/bilgeulak-data" / SOURCE
BROKER = "src/main/bilgeulak/broker.ts"
SEED = 621
# Each topic can occur in titles, path components, both fields, or neither.
TOPICS = [
    "tides coral reefs currents islands ports coast seabirds dunes",
    "orbits moons comets stars planets eclipses telescopes galaxies",
    "ceramics glass weaving murals sculpture ink portraits sketches",
    "gardens seeds orchards soil flowers pollination forests moss",
    "piano rhythm chords flute strings harmony bass tempo",
    "transit rail fares ferries buses cycling timetables stations",
    "graphs sorting arrays tables indexing storage search queries",
    "rain winds clouds snowfall climate storms sunshine fog",
    "bread grains coffee fruit recipes pastry sauces spices",
    "poetry fiction drama essays letters translation folklore novels",
    "museums libraries theaters festivals concerts parks galleries markets",
    "rivers lakes glaciers valleys caves trails summits canyons",
]
KINDS = "domain focus sound group".split()
WORK = "Studio Library Workshop Office Classroom Archive Gallery Lab Desk".split()
FORMS = "overview guide notes review examples diagrams questions glossary lesson index charts".split()
HOSTS = "atlas.test course.test video.test journal.test library.test maps.test forum.test".split()
VIDEO = "youtube.com music.youtube.com m.youtube.com studio.youtube.com".split()
LOOKALIKES = "notyoutube.com youtube.com.example.test youtube.test".split()

# Use the real application preview in memory. No browser, confirmation or execution.
CHECK = """
const {buildSync}=require('esbuild');
const bytes=buildSync({entryPoints:['src/main/bilgeulak/broker.ts'],bundle:true,
 platform:'node',format:'cjs',external:['electron'],write:false}).outputFiles[0].text;
const obj={};new Function('module','require',bytes)(obj,require);
const broker=new obj.exports.Broker();
(async()=>{
 for await (const line of require('readline').createInterface({input:process.stdin})){
   const [tabs,activeId,request,status,targets]=JSON.parse(line);
   const snapshot={profileId:'simulation',workspaceId:'sample',privateMode:false,guestMode:false,tabs,activeId};
   const response=await broker.preview({owner:'exercise',state:async()=>snapshot},request);
   broker.clear();
   require('assert').deepStrictEqual([response.status,(response.targets??[]).map(t=>t.id)],[status,targets]);
 }
})().catch(e=>{console.error(e);process.exitCode=1});
"""


def positions(items):
    return ", ".join(items) or "none"


def scenario(rng, held, kind):
    topics = rng.choice(TOPICS[-2:] if held else TOPICS[:-2]).split()
    word = rng.choice(topics)
    query = rng.choice([word, word.upper(), word.capitalize()])
    workspace, elsewhere = rng.sample(WORK, 2)
    n = rng.randint(3, 9)
    external = rng.randint(1, 8)
    active = str(rng.randint(1, n))
    tabs, listing = [], []
    keep = defaultdict(list)
    targets = []
    domain_positions = []
    seen = set()
    for index in range(1, n+1):
        key = str(index)
        while True:
            topic, path = rng.sample(topics, 2)
            if kind == "group" and rng.random() < .55:
                if rng.random() < .5:
                    topic = word
                else:
                    path = word
            host = rng.choice(rng.choices([HOSTS, VIDEO, LOOKALIKES], [5, 3, 3])[0]
                              if kind == "domain" else HOSTS)
            title = topic.capitalize() + " " + rng.choice(FORMS)
            url = host + "/" + path
            if (title, url) not in seen:
                seen.add((title, url))
                break
        pinned = rng.random() < .24
        muted = rng.random() < .36
        group = rng.choice([query, "", "", "", rng.choice(topics)])
        tabs.append(dict(id=key, title=title, url="https://"+url, pinned=pinned, muted=muted, group=group))
        tags = []
        if active == key:
            tags.append("active")
        if pinned:
            tags.append("pinned")
        if muted and kind == "sound":
            tags.append("muted")
        if group and kind == "group":
            tags.append(f"group {group}")
        flags = ", ".join(tags)
        if held:
            listing.append(f"{key}) {url} — {title}" + (f" ({flags})" if flags else ""))
        else:
            listing.append(f"{key}. {title} at {url}" + (f" [{flags}]" if flags else ""))
        if host in VIDEO:
            domain_positions.append(key)
        if kind == "domain" and host in VIDEO:
            keep["YouTube host"].append(key)
        elif kind in ("focus", "sound") and key == active:
            keep["active"].append(key)
        elif kind in ("domain", "focus") and pinned:
            keep["pinned outside the exception"].append(key)
        elif kind == "sound" and muted:
            keep["already muted in the background"].append(key)
        elif kind == "group" and word not in (title+" "+url).lower():
            keep["no matching text"].append(key)
        elif kind == "group" and group == query:
            keep["matching but already in the requested group"].append(key)
        else:
            targets.append(key)

    request, rule = {
        "focus": ("Close all tabs except the active tab",
                  "Set aside the selected tab first, then protect any other pinned tabs."),
        "domain": ("Close all tabs except YouTube",
                   "Only youtube.com and its subdomains qualify. A longer name ending in another domain or lacking the dot boundary fails."),
        "sound": ("Mute all tabs except the current one",
                  "A pin protects against closing, but does not exempt a background tab from muting. Skip tabs already muted."),
        "group": (f'Group tabs matching "{query}"',
                  "Look in both titles and URLs, ignoring case. Skip exact group memberships even when a title matches."),
    }[kind]
    if kind == "domain" and active in targets:
        targets.remove(active)
        targets.append(active)
        rule += f" The active tab at position {active} would come last in the closing order."
    if kind == "domain" and not domain_positions:
        status, targets = "clarify", []
        rule = "No host qualifies. Ask which site to keep before proposing any closure."
    else:
        status = "preview_only" if targets else "no_change"
    # Holdout uses an independently phrased worksheet and a different inventory layout.
    if held:
        header = f'Practice audit for {workspace}. Evaluate “{request}” using the following list.'
        boundary = f"Ignore the separate {elsewhere} window with its own tab count of {external}."
        if status == "clarify":
            answer = "The requested domain is absent. Seek clarification, leaving the whole window untouched."
        else:
            excluded = [t["id"] for t in tabs if t["id"] not in targets]
            explanation = {
                "domain": "Check the hostname boundary and preserve pins. A selected target follows background targets.",
                "focus": "Protect both the selection and all pins, counting overlaps just once.",
                "sound": "Consider only unmuted pages outside the foreground, regardless of pin status.",
                "group": "Test title and location for the phrase without regard to case, then exclude existing members of that exact group.",
            }[kind]
            answer = (f"{explanation} Positions outside the proposal: {positions(excluded)}. "
                      f"Candidate sequence: {positions(targets)}. Count: {len(targets)} of {n}. "
                      + ("Approval would still be required." if targets else "There is nothing to change."))
    else:
        header = rng.choice([
            f'In this simulation the {workspace} workspace has one window. The request is “{request}”.',
            f'An assistant is reviewing a fictional tab strip in {workspace}. What would “{request}” affect?',
            f'Consider a practice session in {workspace}. Predict the preview for “{request}”.',
            f'Imagine working in {workspace}. Which positions are eligible for “{request}”?',
        ])
        boundary = rng.choice([
            f"The {external} additional open pages in {elsewhere} belong to a different window.",
            f"A second workspace, {elsewhere}, has a separate window with a tab count of {external}.",
        ])
        answer = rule
        if status != "clarify":
            reasons = ". ".join(f"{k.capitalize()}: {positions(v)}" for k, v in keep.items())
            if reasons:
                answer += " " + reasons + "."
            if targets:
                answer += rng.choice([
                    f" Proposed positions in order: {positions(targets)}. That gives {len(targets)} out of {n} for review.",
                    f" From {n} local tabs, the preview would select {len(targets)}. Their positions are {positions(targets)}.",
                    f" The proposal covers {len(targets)} of the {n} tabs here (positions: {positions(targets)}).",
                ])
                answer += rng.choice([" A preview is still awaiting consent.", " This predicts scope only.", " The user would have to confirm."])
            else:
                answer += " No change is needed."
        answer += f" The count excludes all pages in {elsewhere}."
    text = "\n".join([header, boundary, *listing, answer])
    return text, [tabs, active, request, status, targets]


def build(out):
    tokenizer = ROOT / ".cache/bilgeulak-training/localDec12/tokenizer.json"
    if digest(tokenizer) != json.loads(tokenizer.with_name("inventory.json").read_text("utf8"))["files"][tokenizer.name]:
        raise ValueError("Tokenizer hash mismatch")
    tok = Tokenizer.from_file(str(tokenizer))
    stats, seen, states = {}, set(), set()
    with subprocess.Popen(["node", "-e", CHECK], cwd=ROOT, stdin=subprocess.PIPE) as checker:
        for held, name, split, size in [(False, "corpus", "train", 36000), (True, "holdout", "holdout", 800)]:
            rng = random.Random(SEED + int(held))
            counts = Counter()
            tokens = maximum = 0
            with (out/(name+".jsonl")).open("xb") as stream:
                for start in range(0, size, 256):
                    texts = []
                    for i in range(start, min(size, start+256)):
                        kind = KINDS[i % len(KINDS)]
                        text, case = scenario(rng, held, kind)
                        key = sha256(normalize(text).encode()).hexdigest()
                        state = sha256(compact(case[:2]).encode()).digest()
                        if key in seen or state in states:
                            raise ValueError("Duplicate exercise")
                        seen.add(key)
                        states.add(state)
                        checker.stdin.write((compact(case)+"\n").encode())
                        family = f"{SOURCE}-{split}-{kind}"
                        row = dict(id="bp-"+key[:24], language="en", reviewed=False, source=SOURCE,
                                   split=split, family=family, cluster=family, text=text)
                        stream.write((compact(row)+"\n").encode())
                        texts.append(text)
                        counts[kind+"_"+case[3]] += 1
                    batch = [e.ids for e in tok.encode_batch_fast(texts)]
                    if tok.decode_batch(batch) != texts or any(min(e)<2 or len(e)>2046 for e in batch):
                        raise ValueError("Tokenization failure")
                    tokens += sum(len(e)+2 for e in batch)
                    maximum = max(maximum, max(map(len, batch))+2)
            stats[split] = dict(rows=size, tokens=tokens, longest=maximum, outcomes=counts)
        checker.stdin.close()
        if checker.wait(timeout=60):
            raise ValueError("Preview check failed")
    generator = digest(Path(__file__))
    source = dict(source="training/bilgeulak/browser_prose.py", revision=generator, license="pending",
                  evidence="origin.json", reviewer="", training=False, commercial=False, distribution=False,
                  no_personal_data=False)
    write(out/"origin.json", dict(generator=generator, broker=digest(ROOT/BROKER), seed=SEED,
          method="Original synthetic exercises with reserved test hosts and illustrative YouTube hostnames. No network or profile access. Every expected target order and status checked with Broker.preview on mock state.",
          limitations="Repeated templates. Holdout uses separate worksheet wording and topics. No live actions, human assessment or distribution clearance."))
    write(out/"review.json",dict(human_reviewed=False,sources={SOURCE:source},sha256=dict(corpus=digest(out/"corpus.jsonl"))))
    report = dict(status="candidates_only",human_reviewed=False,counts={SOURCE:stats},generator=generator,
                  tokenizer=digest(tokenizer),holdout_sha256=digest(out/"holdout.jsonl"),review_sha256=digest(out/"review.json"))
    write(out/"inventory.json",report)
    for kind in ("corpus","holdout"):
        inputs(out,kind)
        for ref,row in candidate_rows(out,kind):
            if ref["source"] != SOURCE:
                raise ValueError("Invalid source")
    print(compact(report))


if __name__ == "__main__":
    with fresh(DEST) as stage:
        build(stage)
