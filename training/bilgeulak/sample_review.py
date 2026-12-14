"""Deterministic stratified review queue. No acceptance decisions are generated."""
import argparse
from collections import Counter,defaultdict
from hashlib import sha256
import heapq
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from review_selection import inputs,fresh,read
from model import compact
from export import digest,write

BASE=Path(__file__).resolve().parents[2]/".cache/bilgeulak-data"
DEST=BASE/"sample-v2"
SEED="bilgeulak-v1.0-stage1-20261212"
POOLS={"corpus":"english-200m-v2","sft":"sft-v4"}
TARGETS={"pretrain":500,"commands":300,"agents":100,"security":100}
ACTIONS=("settings.open","help.open","bookmarks.add_active","tabs.group_matching","tabs.close_many","tabs.mute_many")


def classify(row):
    if row["split"]!="train":
        return None
    family=row["family"]
    if family.startswith("bu-family-approval-"):
        return "security","approval",19
    if family in ("bu-v4-delegate-permission","bu-v4-delegate-disclosure","bu-v4-delegate-outcome"):
        return "security",family,27
    if "delegate-" in family:
        return "agents",row["target"]["kind"],{"action":40,"clarify":35,"unsupported":25}[row["target"]["kind"]]
    if row["task"] in ACTIONS:
        return "commands",row["task"],42
    if row["task"]=="help_answer":
        return "commands","help_answer",48
    return None


def allocation(counts):
    # Reserve ten items per source. Assign the rest proportionally by largest remainder.
    if len(counts)!=10 or min(counts.values())<10:
        raise ValueError("Unexpected source inventory")
    size=sum(counts.values())
    quotas={k:10+400*n//size for k,n in counts.items()}
    for k in sorted(counts,key=lambda k:(-(400*counts[k]%size),k))[:500-sum(quotas.values())]:
        quotas[k]+=1
    return quotas


def select(out):
    inventory=read(BASE/POOLS["corpus"]/"inventory.json")
    counts={k:v["train"] for k,v in inventory["counts"].items()}
    quotas=allocation(counts)
    bindings={}
    buckets=defaultdict(list)
    populations=Counter()
    limits={}
    for kind,name in POOLS.items():
        folder=BASE/name
        binding=inputs(folder,kind)[0]
        bindings[kind]=binding
        stream=sha256()
        with (folder/(kind+".jsonl")).open("rb") as f:
            for n,line in enumerate(f,1):
                stream.update(line)
                row=json.loads(line)
                if row["reviewed"] is not False or row["language"]!="en":
                    raise ValueError("Unexpected input")
                if kind=="corpus":
                    if row["split"]!="train":
                        raise ValueError("Holdout in corpus")
                    group,stratum,q="pretrain",row["source"],quotas[row["source"]]
                else:
                    selected=classify(row)
                    if not selected:
                        continue
                    group,stratum,q=selected
                key=group,stratum
                limits[key]=q
                populations[key]+=1
                score=int.from_bytes(sha256((SEED+"|"+kind+"|"+row["id"]).encode()).digest(),"big")
                bucket=buckets[key]
                if len(bucket)<q or score < -bucket[0][0]:
                    item=dict(kind=kind,line=n,category=group,stratum=stratum,
                              sha256=sha256(line.rstrip(b"\r\n")).hexdigest(),row=row)
                    heapq.heappush(bucket,(-score,n,item))
                    if len(bucket)>q:
                        heapq.heappop(bucket)
        if stream.hexdigest()!=binding["sha256"]:
            raise ValueError("Changed data")
    if any(populations["pretrain",k]!=v for k,v in counts.items()):
        raise ValueError("Source counts changed")
    index=dict(seed=SEED,bindings=bindings,categories={},approved=0)
    seen=set()
    for group,target in TARGETS.items():
        records=[]
        detail={}
        for key,items in sorted(buckets.items()):
            if key[0]!=group:
                continue
            if len(items)!=limits[key]:
                raise ValueError("Insufficient stratum")
            detail[key[1]]=dict(population=populations[key],sample=len(items))
            records.extend(items)
        if len(records)!=target:
            raise ValueError("Incorrect sample size")
        path=out/(group+".jsonl")
        with path.open("xb") as dest:
            for _,_,item in sorted(records,reverse=True):
                key=item["row"]["id"]
                if key in seen:
                    raise ValueError("Sample overlap")
                seen.add(key)
                dest.write((compact(item)+"\n").encode())
        index["categories"][group]=dict(count=target,strata=detail,sha256=digest(path))
    write(out/"inventory.json",index)


def verify(folder=DEST):
    with TemporaryDirectory() as tmp:
        stage=Path(tmp)
        select(stage)
        for item in stage.iterdir():
            if digest(item)!=digest(folder/item.name):
                raise ValueError("Sample mismatch: "+item.name)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify",action="store_true")
    if parser.parse_args().verify:
        verify()
    else:
        with fresh(DEST) as stage:
            select(stage)
    print(TARGETS)
