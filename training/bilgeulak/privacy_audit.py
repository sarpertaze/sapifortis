"""Offline candidate privacy triage. Only dataset labels, positions and counts leave the scanner."""
import argparse
from collections import Counter, deque
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
from itertools import batched
import json
from pathlib import Path
import re
import unicodedata

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".cache/bilgeulak-data"

# Bind any contextual dispositions to the original line numbers and exact candidate pools.
PINS = {
    "corpus": ("english-200m-v2", 455422, "98ffc8e62d86600d1a70075ebab5356b0fa31edc182be4b83c7c82b23fe303c0"),
    "holdout": ("english-200m-v2", 5377, "2c71bb7e6740c0e1457135479bbf988b17a2c44f4bd1b7c775b248136a9cf392"),
    "sft": ("sft-v4", 100102, "065edeaa00f3245c8856df3dc865c10c6caff0b0cd8a7e3764bf8e90ab94442e"),
}
DIGIT = re.compile(r"\d")
NUMBER = re.compile(r"\d{2}")
NUMERIC_RULES = {
    "long_number": r"(?<!\w)\+?\d(?:[ .()/\-]{0,3}\d){8,18}(?!\w)",
    "phone_context": r"\b(?:mobile|telephone|contact|phone|call me|cell|fax|whatsapp|tel)\b.{0,20}?\d(?:[ .()/\-]{0,3}\d){5,}",
    "street": r"\b\d{1,5}[a-z]? +(?:[\w.'-]+ +){1,4}(?:street|avenue|drive|road|lane|boulevard|terrace|ave|rd|blvd|ln|st)(?!\w)",
    "mailbox": r"\b(?:p\.?\s*o\.?|post office)\s*box\s*\d+",
    "ipv4": r"(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]|\.\d)",
    "birth_or_death": r"\b(?:born|died|birth|dob|obituary|death of)\b[^.\n]{0,65}\b(?:19[2-9]\d|20[012]\d)\b",
    "personal_id": r"\b(?:ssn|social security|passport|national id|tax id|medical record|patient id|account number|iban|driver.s licen[sc]e)\b.{0,18}\d{3,}",

    "location": r"[-+]?\d{1,2}\.\d{4,}\s*[,;]\s*[-+]?\d{1,3}\.\d{4,}",
}
RULES = {key: re.compile(rule) for key,rule in NUMERIC_RULES.items()}
EMAIL = re.compile(r"[\w.+-]{1,64}\s*@\s*[\w-]+(?:\s*\.\s*[\w-]+)+")
MASKED = re.compile(r"\w+\s*(?:\[at\]|\(at\))\s*[\w-]+\s*(?:\[dot\]|\(dot\)|\.)\s*[a-z]{2,}")
CREDENTIAL = re.compile(r"(?:api[ _-]?key|password|passphrase|bearer|access[ _-]?token|client[ _-]?secret|sessionid|authorization)\s*(?:[:=]\s*| +is +| +bearer +)[^\s]{6,}|-----begin [a-z ]*private key-----|\bbearer +[a-z0-9._-]{15,}")
KEY = re.compile(r"\b(?:sk-[a-z0-9_-]{20,}|gh[pousr]_[a-z0-9]{25,}|akia[a-z0-9]{16}|eyj[\w-]{10,}\.[\w-]+\.[\w-]+)\b")
LOCAL = re.compile(r"(?:[a-z]:[\\/]users[\\/]|/(?:home|users)/)[^\s/\\]{2,}")
SOCIAL = re.compile(r"(?<![\w.])@[\w]{3,}\b|(?:instagram|facebook|linkedin|twitter)\.com/[a-z0-9_.-]{3,}")
INVISIBLE = dict.fromkeys(map(ord, "\u200b\u200c\u200d\u2060\ufeff\u00ad"))


IBAN = re.compile(r"\b[a-z]{2}\d{2}(?:[a-z0-9]{11,30}|(?: [a-z0-9]{4}){2,7}(?: [a-z0-9]{1,4})?)\b")
RESIDENTIAL = re.compile(r"\b(?:lived|home of|born|grew up|residence|resided|resident|his home|her home|my address|addressed|address is|send to|home at|my house|house at|apartment|at no)\b")


def valid_bank_id(value):
    value = value.replace(" ", "")
    if not value.isascii() or not 15 <= len(value) <= 34 or not value.isalnum():
        return False
    digits = "".join(c if c.isdigit() else str(ord(c) - 87) for c in value[4:] + value[:4])
    return int(digits) % 97 == 1


def fields(row):
    yield row["text"]
    for item in row.get("context", []):
        yield item["title"]
        yield item["text"]
    target = row.get("target", {})
    if "text" in target:
        yield target["text"]
    for action in target.get("actions", []):
        for value in action["args"].values():
            if isinstance(value, str):
                yield value
            elif isinstance(value, list):
                yield from value


def inspect(text):
    if not text.isascii():
        text = unicodedata.normalize("NFKC", text).translate(INVISIBLE)
    t = text.lower()
    flags = set()
    if DIGIT.search(t):
        if any(word in t for word in ("street","avenue","drive","road","lane","boulevard","terrace"," ave"," rd"," blvd"," ln"," st")):
            for match in RULES["street"].finditer(t):
                flags.add("street")
                if RESIDENTIAL.search(t[max(0,match.start()-75):match.end()+60]):
                    flags.add("residential_context")
        if "box" in t and RULES["mailbox"].search(t):
            flags.add("mailbox")
        if "." in t and RULES["ipv4"].search(t):
            flags.add("ipv4")
        if NUMBER.search(t):
            if any(word in t for word in ("born","died","birth","dob","obituary","death of")) and RULES["birth_or_death"].search(t):
                flags.add("birth_or_death")
            if any(word in t for word in ("ssn","social security","passport","national id","tax id","medical record","patient id","account number","iban","driver")) and RULES["personal_id"].search(t):
                flags.add("personal_id")
            if RULES["location"].search(t):
                flags.add("location")
            if any(valid_bank_id(value) for value in IBAN.findall(t)):
                flags.add("bank_id")
        if sum(c.isdigit() for c in t) >= 6:
            if RULES["long_number"].search(t):
                flags.add("long_number")
            if RULES["phone_context"].search(t):
                flags.add("phone_context")
    if "@" in t:
        if EMAIL.search(t):
            flags.add("email")
        elif SOCIAL.search(t):
            flags.add("social")
    if ("[at]" in t or "(at)" in t) and MASKED.search(t):
        flags.add("masked_email")
    if ".com/" in t and SOCIAL.search(t):
        flags.add("social")
    if ("users" in t or "/home/" in t) and LOCAL.search(t):
        flags.add("local_path")
    if any(v in t for v in ("api","pass","token","bearer","secret","sessionid","authorization","private key")) and CREDENTIAL.search(t):
        flags.add("credential")
    if any(v in t for v in ("sk-","gh","akia","eyj")) and KEY.search(t):
        flags.add("key")
    return sorted(flags)


def scan_batch(batch):
    result = []
    for line, raw in batch:
        row = json.loads(raw)
        flags = inspect("\n".join(fields(row)))
        if flags:
            result.append((line, flags))
    return result


def scan(pool, kind, folder, expected, pin):
    digest = sha256()
    count = 0
    hits = {}
    work = deque()
    with (BASE/folder/(kind+".jsonl")).open("rb") as stream:
        for batch in batched(enumerate(stream, 1), 256):
            for line, raw in batch:
                digest.update(raw)
            count += len(batch)
            work.append(pool.submit(scan_batch, batch))
            if len(work) >= 16:
                hits.update(work.popleft().result())
        for job in work:
            hits.update(job.result())
    if digest.hexdigest() != pin or count != expected:
        raise ValueError("Unexpected candidate revision")
    counts = Counter(k for labels in hits.values() for k in labels)
    return dict(pool=folder, count=count, sha256=pin, automated_counts=dict(counts),
                flagged_count=len(hits), hits=hits)


def binding(folder, kind):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", folder):
        raise ValueError("Invalid pool name")
    root = BASE/folder
    inventory = json.loads((root/"inventory.json").read_bytes())
    raw = (root/"review.json").read_bytes()
    if "review_sha256" in inventory and sha256(raw).hexdigest() != inventory["review_sha256"]:
        raise ValueError("Manifest mismatch")
    manifest = json.loads(raw)
    if kind == "sft":
        pin = inventory["sha256"]["sft"]
        if manifest["sha256"]["sft"] != pin:
            raise ValueError("SFT source mismatch")
        size = inventory["count"]
    else:
        split = "train" if kind == "corpus" else "holdout"
        pin = manifest["sha256"]["corpus"] if kind == "corpus" else inventory["holdout_sha256"]
        size = sum(counts.get(split, 0) for counts in inventory["counts"].values())
    if folder == PINS[kind][0] and (folder, size, pin) != PINS[kind]:
        raise ValueError("Original review pool changed")
    return size, pin


def summarize(results):
    report = dict(status="automated_screen_only", human_reviewed=False,
                  checked=sum(item["count"] for item in results.values()), inputs=results,
                  method="İstem veya metin, SFT bağlam başlığı ve metni, hedef yanıt ve serbest metin eylem girdileri tarandı. NFKC ve görünmez karakter temizliği uygulandı. Konum, iletişim, kimlik, banka, erişim bilgisi ve tarih kalıpları arandı. IBAN biçiminde mod 97 denetlendi. Satır numaraları birden başlar.",
                  limits="Ham içerik saklanmadı. Kurallar takma adları, dolaylı kimliği, özel biçimleri veya tüm dilleri kapsamıyor. Eşleşme kişisel veri kanıtı değildir. Eşleşme olmaması da gizlilik güvencesi sağlamaz.",
                  scanner_sha256=sha256(Path(__file__).read_bytes()).hexdigest())
    # Only apply this contextual assessment to the exact reviewed inputs and hit set.
    hit_hash = sha256(json.dumps([list(item["hits"].items()) for item in results.values()],
                                 separators=(",", ":")).encode()).hexdigest()
    if all(item["sha256"] == PINS[kind][2] for kind, item in results.items()) and hit_hash == "0a134f6d155cf51d4d9abc0ab09ca7a95a79234722a2a649eae4d4217719e3b3":
        report.update(status="screen_and_context_checks", confirmed_high_risk=0,
                      quarantine={kind: [] for kind in PINS},
                      precautionary_review=dict(corpus=[87353,187800,262729,276313,288091,315482,354456,357647,383938],
                                                holdout=[],sft=[]),
                      findings="Kural eşleşmeleri kaynak ve bağlam göstergeleriyle incelendi. Adres kalıbına uyan 232 eğitim satırının 177’si kitap, 55’i ansiklopedi kaydı. Konut sözcüklerine yakın 11 kitap satırının üçünde dört basamaklı tarih ile St. kısaltması birleşiyor. Diğer sekiz satır ve bir kitap posta kutusu ihtiyaten ayrı listelendi. Ayrılmış sınamadaki üç eşleşme eski kitaplardaki St. kısaltmasıyla ilgili. Telefon ve kimlik yakınlığı işaretleri eski kitaplarda sayı dizileriyle, tarih işaretleri ansiklopedi metinlerinde ölüm ifadeleriyle ilişkili. Erişim terimi eşleşmelerinde açıklama ve anlatı bağlamları, dosya yolu eşleşmesinde Python belgesi görüldü. Güncel kişiye ait iletişim, özel konut, kimlik veya gerçek erişim bilgisi doğrulanmadı. Bu değerlendirme toplu kaynak kontrolleri ve seçilmiş maskeli bağlamlar ile sınırlıdır.")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pool", default="english-200m-v2")
    parser.add_argument("--sft", default="sft-v4")
    parser.add_argument("--report", type=Path, help="Fresh JSON destination. Otherwise print to stdout.")
    args = parser.parse_args()
    results = {}
    with ProcessPoolExecutor(max_workers=8) as pool:
        for kind in PINS:
            folder = args.sft if kind == "sft" else args.pool
            results[kind] = scan(pool, kind, folder, *binding(folder, kind))
    report = summarize(results)
    payload = json.dumps(report, indent=2, ensure_ascii=False)
    if args.report:
        with args.report.open("x", encoding="utf8") as file:
            file.write(payload + "\n")
    else:
        print(payload)


if __name__ == "__main__":
    main()
