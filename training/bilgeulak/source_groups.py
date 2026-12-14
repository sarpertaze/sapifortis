"""Review shared source evidence once, writing separately bound records atomically."""
from contextlib import closing
from hashlib import sha256
import sqlite3
from model import compact
from review_selection import read
from export import digest
from check_prose import BASE, require

E=BASE.parents[1]/"evidence/local/bilgeulak-v1/training"
CURRENT={"corpus":"english-200m-v4","holdout":"english-200m-v4","sft":"sft-v5"}
GROUPS={
    "Python":("python",), "MDN":("mdn/content",), ".NET":("dotnet/docs",),
    "Sapifortis Yardım":("dec12-screening-candidates/sapifortis",),
    "Tarayıcı örnekleri":("browser-prose/browser-prose",),
    "Komutlar ve Yardım · SFT":("bilgeulak-examples",),
    "Wikipedia":("dec12-screening-candidates/encyclopedia",),
    "Kitaplar":("books-v1/pg-filtered",)
}


def setup(pool):
    audit=read(E/"privacy-v4.json")["inputs"][pool.kind]
    require(audit["pool"]==pool.name and audit["sha256"]==pool.binding["sha256"] and
            audit["count"]==pool.total and audit["flagged_count"]==0 and not audit["hits"],"Privacy review changed")
    pool.screened=True
    notes=read(E/("stage1-sft.json" if pool.kind=="sft" else "stage1-sources.json"))
    for key,form in pool.sheet["sources"].items():
        item=notes[key]
        entry={k:item[k] for k in ("terms","obligations","unresolved","urls")}
        if pool.kind=="sft":
            entry["terms"]=entry["terms"].replace("SFT v4","SFT v5")
            entry["unresolved"]="Sentetik örnekler ve Yardım alıntıları için eğitim, ticari kullanım ve dağıtım dayanağını belirtin. 1.514 komut ve 520 Yardım sorusu yeniden yazıldı. Tarama, insan kararının yerini tutmaz."
        else:
            require(item["evidence_sha256"]==form["upstream_sha256"],"Notice changed")
            entry["unresolved"]=entry["unresolved"].replace("4.201","4.198")
        pool.notes[key]=entry
    from review_selection import decisions_in
    for item in decisions_in(pool.forms/"rows.jsonl"):
        pool.first.setdefault(item["source"],item["line"])
        if len(pool.first)==len(pool.sheet["sources"]):
            break
    if pool.kind=="holdout":
        import csv
        table=E/"stage1-holdout-books.csv"
        require(digest(table)==read(E/"stage1-holdout-books.json")["csv_sha256"],"Edition list changed")
        with table.open(encoding="utf-8-sig") as f:
            pending={"book-"+r["book_id"] for r in csv.DictReader(f) if r["status"]=="needs-review"}
        for n,row in enumerate(decisions_in(pool.rows.path),1):
            if row["cluster"] in pending:
                pool.flags[n]=["edition_review"]


def groups(pools,conn):
    counts=read(pools["corpus"].folder/"inventory.json")["counts"]
    result=[]
    for title,(suffix,) in GROUPS.items():
        kind="sft" if suffix=="bilgeulak-examples" else "corpus"
        pool=pools[kind]
        keys=[suffix] if suffix in pool.originals else ["tech-prose/"+suffix,"dec12-screening-candidates/"+suffix]
        first=pool.originals[keys[0]]
        entries=[]
        marks=[]
        for name in keys:
            original=pool.originals[name]
            require(all(original.get(k)==first.get(k) for k in ("revision","source","archive_sha256","license")),"Conflicting revisions")
            saved=conn.execute("SELECT data FROM source_review WHERE pool=? AND source=?",(pool.key,name)).fetchone()
            from dataset import read_json
            form=read_json(saved[0]) if saved else pool.sheet["sources"][name]
            state=("accepted" if form["accepted"] else "excluded") if saved else "pending"
            count=pool.total if kind=="sft" else counts[name]["train"]
            entries.append(dict(name=name,count=count,state=state,kind=kind,first=pool.first[name],
                proof_sha256=form.get("rights_sha256"),**pool.notes[name]))
            marks.append((pool.key,name,pool.sheet["sources"][name]["upstream_sha256"],saved))
        license=first["license"].removesuffix(", jurisdiction review pending")
        result.append(dict(key=suffix,title=title,license="" if license=="pending" else license,
                           revision=first["revision"],entries=entries,binding=sha256(compact(marks).encode()).hexdigest()))
    return dict(groups=result,privacy="Geniş taramadaki 224 olası eşleşme ayrıldı. Yeni sürümde 557.641 kayıtta aynı kurallarla eşleşme yok. Bu sonuç kişisel veri bulunmadığını kanıtlamaz. Ön eğitim kararları ayrılmış sınama kümesine uygulanmaz.")


def process(pools,request=None):
    with closing(sqlite3.connect(pools["corpus"].db)) as conn,conn:
        if request is not None:
            conn.execute("BEGIN IMMEDIATE")
        data=groups(pools,conn)
        if request is None:
            return data
        group=next((g for g in data["groups"] if g["key"]==request["key"]),None)
        require(group and group["binding"]==request["binding"],"Stale decision")
        for entry in group["entries"]:
            name=entry["name"]
            pool=pools[entry["kind"]]
            pool.decide_source(dict(request,source=name,kind=pool.kind,pool=pool.name,revision=group["revision"],
                evidence_sha256=pool.sheet["sources"][name]["upstream_sha256"]),conn)
        return dict(ok=True)
