"""Repair the English instructions without modifying any execution target."""
from pathlib import Path
from hashlib import sha256
import json
import re
import subprocess
import unicodedata
from check_prose import BASE,require
from export import digest,write
from review_selection import inputs,read,fresh
from repair_help import repair

ROOT=BASE.parents[1]
E=ROOT/"evidence/local/bilgeulak-v1/training"
FIXES=[
    ("screen (?:up )?on screen","panel on screen"),
    ("preview for me to review","preview of the proposed changes"),
    ("open YouTube pages open","YouTube pages open"),
    ("all tabs other than all tabs","every tab except the ones"),
    ("an ad playing coming","an ad playing"),
]


def canonical(s):
    return re.sub(r"[.!?]$",""," ".join(unicodedata.normalize("NFKC",s).lower().split()))


def main():
    folder=BASE/"sft-v4"
    binding,sources=inputs(folder,"sft")
    inventory=read(folder/"inventory.json")
    audit=read(E/"sample-commands-language.json")
    require(binding["sha256"]==audit["sft_sha256"] and [a["pattern"] for a in audit["patterns"]]==[a for a,_ in FIXES],"Changed evidence")
    rows=[json.loads(line) for line in (folder/"sft.jsonl").read_bytes().splitlines()]
    flagged={n for item in audit["patterns"] for n in item["lines"]}
    fixture=read(ROOT/"tests/bilgeulak/independent-cases.json")
    seen={canonical(r[1]) for cases in fixture.values() for r in cases}
    ids=set()
    repairs=[]
    for n,r in enumerate(rows,1):
        if n not in flagged and r["task"]!="help_answer":
            seen.add(canonical(r["text"]))
            ids.add(r["id"])
    for n,r in enumerate(rows,1):
        if r["task"]=="help_answer":
            text=repair(r,n)["text"]
        elif n in flagged:
            text=r["text"]
            for pattern,replacement in FIXES:
                text=re.sub(pattern,replacement,text,flags=re.I)
        else:
            continue
        key=canonical(text)
        uid="bu-"+sha256(key.encode()).hexdigest()[:20]
        require(text!=r["text"] and uid not in ids and key not in seen,"Duplicate at "+str(n))
        require(not any(re.search(pattern,text,re.I) for pattern,_ in FIXES),"Lingering pattern")
        ids.add(uid)
        seen.add(key)
        repairs.append(dict(line=n,old=r["id"],new=uid,task=r["task"],split=r["split"]))
        rows[n-1]={**r,"id":uid,"text":text}
    require(len(repairs)==2034 and len(ids)==len(rows)==100102,"Unexpected counts")
    with fresh(BASE/"sft-v5") as out:
        dest=out/"sft.jsonl"
        with dest.open("xb") as file:
            for row in sorted(rows,key=lambda x:x["id"]):
                file.write((json.dumps(row,ensure_ascii=False,separators=(",",":"))+"\n").encode())
        subprocess.run(["node",str(Path(__file__).with_name("check-targets.mjs")),str(dest)],check=True)
        write(out/"changes.json",repairs)
        pin=digest(dest)
        source=inventory["source"]
        scripts=[Path(__file__).resolve(),Path(__file__).with_name("repair_help.py").resolve(),folder/"sft.jsonl",folder/"inventory.json"]
        inventory["inputs"].update({f.relative_to(ROOT).as_posix():digest(f) for f in scripts})
        inventory.update(revision=5,sha256=dict(sft=pin),repairs=digest(out/"changes.json"),
              provenance="Local synthetic templates. Reworded 1514 action requests and 520 Help queries, including 24 evaluation cases. Same targets, splits and retrieved context. Evaluation is a development set.")
        write(out/"inventory.json",inventory)
        sources[source].update(revision=pin,source="training/bilgeulak/repair_sft.py")
        write(out/"review.json",dict(sources=sources,human_reviewed=False,sha256=dict(sft=pin)))
        print(len(repairs),pin)


if __name__=="__main__":
    main()
