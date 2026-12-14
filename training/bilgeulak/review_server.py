"""Loopback-only, single-reviewer UI. Keep candidate files and initial forms immutable."""
import argparse
from array import array
from bisect import bisect_right
from contextlib import closing
from datetime import date
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from secrets import compare_digest, token_hex
import sqlite3
from urllib.parse import parse_qs, urlsplit

from dataset import read_json
from model import compact
from review_selection import approved, fresh, inputs, local_file, read, decisions_in
from export import digest, write

BASE = Path(__file__).resolve().parents[2]/".cache/bilgeulak-data"
POOLS = {"corpus":"english-200m-v1","holdout":"english-200m-v1","sft":"sft-v4"}


class Lines:
    def __init__(self, path):
        self.path = path
        self.stamp = path.stat()
        self.starts = array("Q", [0])
        with path.open("rb") as file:
            for line in file:
                self.starts.append(self.starts[-1]+len(line))

    def get(self, line):
        if type(line) is not int or not 1 <= line < len(self.starts):
            raise ValueError("Invalid line")
        stat = self.path.stat()
        if (stat.st_size,stat.st_mtime_ns) != (self.stamp.st_size,self.stamp.st_mtime_ns):
            raise ValueError("Changed file")
        with self.path.open("rb") as file:
            file.seek(self.starts[line-1])
            return file.readline().rstrip(b"\r\n")


class Pool:
    def __init__(self, base, kind, name):
        self.kind = kind
        self.folder = base/name
        self.forms = base/"review-dec12"/(name+"-"+kind)
        self.binding = inputs(self.folder,kind)[0]
        self.sheet = read(self.forms/"sources.json")
        if self.sheet["binding"] != self.binding:
            raise ValueError("Changed forms")
        self.rows = Lines(self.folder/(kind+".jsonl"))
        self.decisions = Lines(self.forms/"rows.jsonl")
        self.total = len(self.rows.starts)-1
        if not self.total or self.total != len(self.decisions.starts)-1:
            raise ValueError("Incomplete forms")
        self.key = sha256(compact(self.binding).encode()).hexdigest()
        self.owner_authorized = False
        self.flags = {}
        if base == BASE:
            evidence = BASE.parent.parent/"evidence/local/bilgeulak-v1/training"
            owner = evidence/"owner-local-approval-20261212.json"
            if owner.exists():
                receipt = read(owner)
                self.owner_authorized = receipt.get("local_training_authorized") is True and any(
                    x["binding"] == self.binding and x["records"] == self.total for x in receipt["datasets"])
            report = evidence/"triage-dec12.json"
            if report.exists():
                screening = read(report)["inputs"][kind]
                if screening["sha256"] == self.binding["sha256"]:
                    self.flags = {int(n):reasons for n,reasons in screening["lines"].items()}
        self.flagged = sorted(self.flags)
        self.db = self.forms.parent/"decisions.sqlite3"
        with closing(sqlite3.connect(self.db)) as conn:
            conn.execute("CREATE TABLE IF NOT EXISTS decision (pool TEXT, line INTEGER, data TEXT, PRIMARY KEY(pool,line))")

    def get(self, line):
        raw = self.rows.get(line)
        row = read_json(raw.decode())
        with closing(sqlite3.connect(self.db)) as conn:
            entry = conn.execute("SELECT data FROM decision WHERE pool=? AND line=?", (self.key,line)).fetchone()
        form = read_json(entry[0] if entry else self.decisions.get(line).decode())
        if (form["line"],form["sha256"],form["id"],form["source"]) != (
                line,sha256(raw).hexdigest(),row["id"],row["source"]):
            raise ValueError("Invalid row binding")
        following = self.flagged[bisect_right(self.flagged,line) % len(self.flagged)] if self.flagged else None
        return dict(kind=self.kind,line=line,total=self.total,row=row,decision=form,source=self.sheet["sources"][row["source"]],
                    owner_authorized=self.owner_authorized, flags=self.flags.get(line,[]),
                    next_flagged=following, flagged_count=len(self.flagged))

    def decide(self, request):
        line = request["line"]
        form = self.get(line)["decision"]
        reviewer = request["reviewer"]
        accept = request["accepted"]
        privacy = request["no_personal_data"]
        if (request["kind"] != self.kind or form["sha256"] != request["sha256"]
                or type(accept) is not bool or type(privacy) is not bool
                or not isinstance(reviewer,str) or not reviewer.strip() or not reviewer.isprintable()
                or len(reviewer)>120):
            raise ValueError("Invalid decision")
        form.update(accepted=accept,reviewer=reviewer.strip(),reviewed_on=date.today().isoformat(),
                    no_personal_data=privacy if accept else False)
        if accept:
            approved(form)
        with closing(sqlite3.connect(self.db)) as conn, conn:
            conn.execute("INSERT OR REPLACE INTO decision VALUES (?,?,?)",(self.key,line,compact(form)))

    def excluded_lines(self, selection):
        if self.kind not in ("corpus","holdout"):
            raise ValueError("Screening applies only to prose")
        record = read(selection/"selection.json")[self.kind]
        excluded = selection/(self.kind+"-excluded.jsonl")
        remaining = selection/(self.kind+".jsonl")
        if (record["original_sha256"] != self.binding["sha256"]
                or digest(excluded) != record["excluded_sha256"]):
            raise ValueError("Wrong screening snapshot")
        skipped = {}
        for item in decisions_in(excluded):
            n = item["line"]
            if n in skipped or sha256(self.rows.get(n)).hexdigest()!=item["sha256"]:
                raise ValueError("Excluded row changed")
            skipped[n] = item["sha256"]
        if (len(skipped) != record["excluded"] or record["remaining"] + len(skipped) != self.total
                or set(skipped) != set(self.flags)):
            raise ValueError("Inconsistent exclusions")
        retained = sha256()
        with self.rows.path.open("rb") as src:
            for n,line in enumerate(src,1):
                if n not in skipped:
                    retained.update(line)
        if retained.hexdigest()!=record["remaining_sha256"] or digest(remaining)!=retained.hexdigest():
            raise ValueError("Retained rows changed")
        return skipped

    def materialize(self, out, selection=None):
        if out.resolve().is_relative_to(self.folder.resolve()) or out.resolve().is_relative_to(self.forms.resolve()):
            raise ValueError("Use a separate directory")
        skipped = self.excluded_lines(selection) if selection else {}
        accepted = held = 0
        with fresh(out) as stage, closing(sqlite3.connect(self.db)) as conn:
            conn.execute("BEGIN")
            cursor = iter(conn.execute("SELECT line,data FROM decision WHERE pool=? ORDER BY line",(self.key,)))
            current = next(cursor,None)
            with (stage/"rows.jsonl").open("xb") as dest, (self.forms/"rows.jsonl").open("rb") as src:
                for i,raw in enumerate(src,1):
                    if current and i == current[0]:
                        form = read_json(current[1])
                        if form["line"] != i or form["sha256"] != sha256(self.rows.get(i)).hexdigest():
                            raise ValueError("Invalid stored decision")
                        if form["accepted"] is True:
                            approved(form)
                        raw = (compact(form)+"\n").encode()
                        current = next(cursor,None)
                    form = read_json(raw.decode("utf8"))
                    if i in skipped:
                        if form["sha256"] != skipped[i] or form["line"] != i:
                            raise ValueError("Screening decision mismatch")
                        held += int(form["accepted"] is True)
                        # Leave original decisions intact. Only this export excludes these rows.
                        raw = (compact(dict(form,accepted=False,screened_out=True))+"\n").encode()
                    elif form["accepted"] is True:
                        approved(form)
                        accepted += 1
                    dest.write(raw)
            if current or i != self.total or self.binding != inputs(self.folder,self.kind)[0]:
                raise ValueError("Data changed")
            (stage/"sources.json").write_bytes((self.forms/"sources.json").read_bytes())
            if selection:
                write(stage/"screening.json",dict(selection_sha256=digest(selection/"selection.json"),
                      excluded=len(skipped),excluded_with_prior_acceptance=held,
                      remaining=self.total-len(skipped),accepted=accepted))
            for source in self.sheet["sources"].values():
                if source.get("rights_file"):
                    path = local_file(self.forms,source["rights_file"])
                    (stage/path.name).write_bytes(path.read_bytes())
        return dict(kind=self.kind,total=self.total,excluded=len(skipped),accepted=accepted,
                    source_forms_accepted=sum(s.get("accepted") is True for s in self.sheet["sources"].values()))


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def reply(self, status, data):
        html = isinstance(data,str)
        body = (data if html else compact(data)).encode()
        self.send_response(status)
        self.send_header("Content-Type",("text/html" if html else "application/json")+"; charset=utf-8")
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy","default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self):
        host = "127.0.0.1:"+str(self.server.server_port)
        if self.headers.get("Host") != host or self.headers.get("Origin","http://"+host) != "http://"+host:
            return self.reply(403,dict(error="Erişim reddedildi."))
        if self.path == "/" and self.command=="GET":
            return self.reply(200,self.server.page)
        if not compare_digest(self.headers.get("X-Review","").encode(),self.server.token.encode()):
            return self.reply(403,dict(error="Oturumu yenileyin."))
        try:
            url = urlsplit(self.path)
            if self.command=="GET" and url.path=="/api/row":
                query = parse_qs(url.query)
                return self.reply(200,self.server.pools[query["kind"][0]].get(int(query["line"][0])))
            if self.command=="POST" and self.path=="/api/decision":
                size = int(self.headers["Content-Length"])
                if not 0<size<=4096 or self.headers.get_content_type()!="application/json":
                    raise ValueError()
                request = read_json(self.rfile.read(size).decode())
                self.server.pools[request["kind"]].decide(request)
                return self.reply(200,dict(ok=True))
            return self.reply(404,dict(error="Bulunamadı."))
        except (KeyError,ValueError,TypeError,OSError,sqlite3.Error):
            return self.reply(400,dict(error="Satır veya karar doğrulanamadı. Sayfayı yenileyin."))

    do_GET = do_POST = handle_request


def server(pools, port=0):
    page = Path(__file__).with_name("review.html").read_text("utf8")
    http = ThreadingHTTPServer(("127.0.0.1",port),Handler)
    http.pools = pools
    http.token = token_hex(32)
    http.page = page.replace("__REVIEW_TOKEN__",http.token)
    return http


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--materialize",choices=POOLS)
    parser.add_argument("--output",type=Path)
    parser.add_argument("--screened-subset",type=Path)
    parser.add_argument("--port",type=int,default=0)
    args = parser.parse_args()
    if bool(args.output) != bool(args.materialize) or (args.screened_subset and not args.materialize):
        parser.error("Use --materialize with --output")
    if args.materialize:
        selection = args.screened_subset
        if selection is None and args.materialize in ("corpus", "holdout"):
            selection = BASE/(POOLS[args.materialize]+"-screened")
        print(compact(Pool(BASE,args.materialize,POOLS[args.materialize]).materialize(args.output,selection)))
    else:
        with server({k:Pool(BASE,k,n) for k,n in POOLS.items()},args.port) as http:
            print(f"http://127.0.0.1:{http.server_port}/",flush=True)
            http.serve_forever()
