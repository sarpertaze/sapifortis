"""Separate work-level date metadata for local review. Never approve rights or rows."""
from collections import Counter
import csv
import gzip
import hashlib
import json
from pathlib import Path
import re
import tarfile
import xml.etree.ElementTree as ET
import zipfile

from author_review import assess_authors
from translator_review import assess_translators

ROOT = Path(__file__).resolve().parents[2]
E = ROOT/"evidence/local/bilgeulak-v1/training"
PG = ROOT/".cache/bilgeulak-data/upstream/pg-filtered"
ARCHIVE = PG/"rdf-20261115.tar.zip"
D = "{http://purl.org/dc/terms/}"
P = "{http://www.gutenberg.org/2009/pgterms/}"
M = "{http://id.loc.gov/vocabulary/relators/}"
R = "{http://www.w3.org/1999/02/22-rdf-syntax-ns#}"


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()


def parse(raw,number):
    if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
        raise ValueError("Unexpected entity definition")
    book = ET.fromstring(raw).find(P+"ebook")
    if book is None or book.attrib.get(R+"about")!="ebooks/"+number:
        raise ValueError("Mismatched book ID")
    agents = {"authors":[],"translators":[],"others":[]}
    for el in book:
        if el.tag==D+"creator":
            group="authors"
        elif el.tag==M+"trl":
            group="translators"
        elif el.tag.startswith(M) or el.tag==D+"contributor":
            group="others"
        else:
            continue
        people=el.findall(P+"agent")
        if not people:
            agents[group].append(dict(name="",death=""))
        for agent in people:
            agents[group].append(dict(name=agent.findtext(P+"name",""),death=agent.findtext(P+"deathdate","")))
    return book.findtext(D+"rights",""),book.findtext(D+"title",""),agents


def catalogue(wanted):
    result={}
    with zipfile.ZipFile(ARCHIVE) as z:
        files=z.infolist()
        if len(files)!=1 or files[0].file_size>3_000_000_000:
            raise ValueError("Unexpected catalog format")
        with z.open(files[0]) as src,tarfile.open(fileobj=src,mode="r|",bufsize=1024*1024) as tar:
            for member in tar:
                if not member.isfile():
                    continue
                match=re.fullmatch(r"pg(\d+)\.rdf",Path(member.name).name)
                if not match or match[1] not in wanted:
                    continue
                n=match[1]
                if member.size>8_000_000 or n in result:
                    raise ValueError("Invalid catalog member")
                result[n]=parse(tar.extractfile(member).read(),n)
            while src.read(1024*1024):
                pass
    return result


def safe(value):
    if not isinstance(value,str):
        return value
    value=" ".join(value.split())
    return "'"+value if value.startswith(("=","+","-","@")) else value


def main():
    cap=json.loads((E/"source-capacity-dec12.json").read_bytes())
    wanted={k[5:] for k in cap["rows"] if k.startswith("book-")}
    if digest(PG/"source.json.gz")!=json.loads((E/"source-identity-checks.json").read_bytes())["sources"]["books-v1/pg-filtered"]["sha256"]:
        raise ValueError("Corpus archive changed")
    hints={}
    with gzip.open(PG/"source.json.gz","rb") as f:
        for line in f:
            item=json.loads(line)
            n=str(item["id"])
            if n in wanted:
                hints[n]=(item["metadata"]["title"],item["text"][:6000])
    if set(hints)!=wanted:
        raise ValueError("Missing book headers")
    records=catalogue(wanted)
    groups={k:[] for k in ("authors","translators","date-candidates","needs-review")}
    for n in sorted(wanted,key=int):
        title,hint=hints[n]
        rights,official,agents=records.get(n,("","",dict(authors=[],translators=[],others=[])))
        a,ay=assess_authors(agents["authors"])
        t,ty=assess_translators(agents["translators"],title+" "+official,hint)
        reasons=[]
        if rights.strip()!="Public domain in the USA.":
            reasons.append("check_catalog_rights")
        if a!="date_candidate":
            reasons.append("author_"+a)
        if t not in ("date_candidate","not_listed"):
            reasons.append("translator_"+t)
        if agents["others"] and assess_authors(agents["others"])[0]!="date_candidate":
            reasons.append("additional_contributors")
        key="book-"+n
        common=dict(book_id=n,rows=cap["rows"][key],tokens=cap["tokens"][key],title=title,link="https://www.gutenberg.org/ebooks/"+n)
        for group,status,year in (("authors",a,ay),("translators",t,ty)):
            people=agents[group]
            groups[group].append(dict(**common,status=status,latest_death=year,credits=" | ".join(
                person["name"]+" ("+(person["death"] or "?")+")" for person in people)))
        groups["needs-review" if reasons else "date-candidates"].append(dict(**common,
            reason=";".join(reasons) or "date_screen_only",author_status=a,translator_status=t,
            other_contributors=len(agents["others"]),catalog_rights=rights))
    dest=E/"book-review"
    dest.mkdir(exist_ok=False)
    summary=dict(status="metadata_screen_only",cutoff=1955,catalog_sha256=digest(ARCHIVE),
                 corpus_sha256=cap["corpus_sha256"],catalog_matches=len(records),books=len(wanted))
    for name,data in groups.items():
        with (dest/(name+".csv")).open("x",newline="",encoding="utf-8-sig") as f:
            writer=csv.DictWriter(f,fieldnames=list(data[0]))
            writer.writeheader()
            for row in data:
                writer.writerow({k:safe(v) for k,v in row.items()})
        summary[name]=dict(books=len(data),rows=sum(r["rows"] for r in data),tokens=sum(r["tokens"] for r in data),
                           counts=Counter(r.get("status",r.get("reason")) for r in data))
    (dest/"summary.json").write_text(json.dumps(summary,indent=2),encoding="utf8")
    print(json.dumps(summary))


if __name__=="__main__":
    main()
