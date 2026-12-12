"""Exercise decisions and checkpoint transitions on temporary fixtures only."""
from http.client import HTTPConnection
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from export import write,digest
from pilot import save_marker,validate_plan_stage
from review_selection import template,read
from review_server import Pool,server


class ReviewTests(unittest.TestCase):
    def test_single_decision_roundtrip(self):
        with TemporaryDirectory() as temp:
            base = Path(temp)
            src = base/"demo"
            src.mkdir()
            (base/"review-dec12").mkdir()
            forms = base/"review-dec12/demo-corpus"
            candidate = src/"corpus.jsonl"
            candidate.write_bytes(b''.join((json.dumps(dict(id=i,text="example",split="train",source="unit",
                family=i,cluster=i,language="en",reviewed=False))+"\n").encode() for i in ("x","y")))
            (src/"notice.txt").write_bytes(b"test")
            write(src/"review.json",dict(sha256={"corpus":digest(candidate)},
                  sources=dict(unit=dict(source="fixture",license="pending",revision="test",evidence="notice.txt"))))
            write(src/"inventory.json",dict(review_sha256=digest(src/"review.json")))
            template(src,"corpus",forms)
            pool = Pool(base,"corpus","demo")
            with server({"corpus":pool}) as http:
                thread = Thread(target=http.serve_forever)
                thread.start()
                try:
                    def post(body, token):
                        conn = HTTPConnection(*http.server_address,timeout=4)
                        try:
                            conn.request("POST","/api/decision",json.dumps(body),
                                         {"Content-Type":"application/json","X-Review":token})
                            return conn.getresponse().status
                        finally:
                            conn.close()
                    payload = dict(kind="corpus",line=1,sha256=pool.get(1)["decision"]["sha256"],
                                   accepted=True,no_personal_data=True,reviewer="test-only")
                    self.assertEqual(post(payload,"incorrect"),403)
                    for edit in (dict(sha256="changed"),dict(line=2),dict(no_personal_data=False),dict(reviewer="")):
                        self.assertEqual(post(payload|edit,http.token),400)
                    self.assertFalse(pool.get(1)["decision"]["accepted"])
                    self.assertEqual(post(payload,http.token),200)
                    self.assertTrue(pool.get(1)["decision"]["accepted"])
                    self.assertFalse(pool.get(1)["source"]["accepted"])
                    pool.materialize(base/"out")
                    rows = (base/"out/rows.jsonl").read_text().splitlines()
                    self.assertEqual([json.loads(r)["accepted"] for r in rows],[True,False])
                    subset = base/"subset"
                    subset.mkdir()
                    first,second = candidate.read_bytes().splitlines(keepends=True)
                    excluded = subset/"corpus-excluded.jsonl"
                    excluded.write_text(json.dumps(dict(line=1,sha256=sha256(first.rstrip()).hexdigest()))+"\n")
                    retained = subset/"corpus.jsonl"
                    retained.write_bytes(second)
                    write(subset/"selection.json",dict(corpus=dict(original_sha256=digest(candidate),
                        excluded_sha256=digest(excluded),remaining_sha256=digest(retained),excluded=1,remaining=1)))
                    pool.flags = {1:["fixture"]}
                    result = pool.materialize(base/"filtered",subset)
                    self.assertEqual((result["accepted"],result["excluded"]),(0,1))
                    self.assertTrue(pool.get(1)["decision"]["accepted"])
                    self.assertEqual(read(base/"filtered/screening.json")["excluded_with_prior_acceptance"],1)
                    retained.write_bytes(first)
                    with self.assertRaisesRegex(ValueError,"Retained rows changed"):
                        pool.materialize(base/"invalid",subset)
                    self.assertFalse((base/"invalid").exists())
                    self.assertEqual(post(payload|dict(accepted=False,no_personal_data=False),http.token),200)
                    self.assertFalse(pool.get(1)["decision"]["accepted"])
                finally:
                    http.shutdown()
                    thread.join()

    def test_budget_order(self):
        state = dict(pretrain=50000000,stage_completed=50000000)
        validate_plan_stage(state,"pretrain",100000000)
        with self.assertRaises(ValueError):
            validate_plan_stage(state,"pretrain",200000000)
        with self.assertRaises(ValueError):
            validate_plan_stage(state,"sft",None)
        validate_plan_stage(dict(pretrain=200000000,stage_completed=200000000),"sft",None)
        with TemporaryDirectory() as tmp:
            marker = Path(tmp)/"marker.json"
            save_marker(marker,state)
            save_marker(marker,state)
            with self.assertRaises(ValueError):
                save_marker(marker,dict(pretrain=0))
            self.assertEqual(read(marker),state)
