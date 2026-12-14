"""Read-only, local review navigation. Does not create decisions or clear data."""
from collections import defaultdict
from itertools import zip_longest
from pathlib import Path
import json

from check_prose import BASE, require
from review_selection import candidate_rows, decisions_in, inputs, read


def index(name, kind):
    folder = BASE/name
    decisions = BASE/"review-dec12"/(name+"-"+kind)
    sheet = read(decisions/"sources.json")
    require(sheet["binding"] == inputs(folder,kind)[0], "Stale selection")
    groups = defaultdict(list)
    prompts = {}
    for pair, form in zip_longest(candidate_rows(folder,kind),decisions_in(decisions/"rows.jsonl")):
        require(pair and form, "Incomplete forms")
        ref, row = pair
        require(all(form.get(k)==v for k,v in ref.items()), "Stale row")
        key = (row["split"],row["task"],row["family"]) if kind=="sft" else (row["split"],row["source"],"")
        groups[key].append(ref["line"])
        if kind=="sft" and key not in prompts:
            prompts[key] = row["text"]+" → "+json.dumps(row["target"],ensure_ascii=False)
    print(f"\n## {name} / {kind}\n")
    print(f"[Adaylar](../../{name}/{kind}.jsonl) · [Kaynaklar]({name}-{kind}/sources.json) · [Kararlar]({name}-{kind}/rows.jsonl)\n".replace("../../","../"))
    print("| Bölüm | Kaynak veya görev | Aile | Kayıt | İlk satır |")
    print("|---|---|---|---:|---:|")
    for (split,task,family),lines in sorted(groups.items()):
        print(f"| {split} | {task} | {family} | {len(lines)} | {lines[0]} |")
    if prompts:
        print("\n### Her aileden bir örnek\n")
        for key, text in sorted(prompts.items()):
            print(f"**{key[0]} · {key[1]} · Satır {groups[key][0]}**\n\n    {text}\n")


if __name__ == "__main__":
    print("# Bilgeulak v1.0 veri inceleme dizini\n")
    print("Bu dizin otomatik üretildi. Her satır numarası ilgili aday ve karar dosyasında aynı kaydı gösterir. "
          "Bir aileden alınan örnek yalnızca yön bulmaya yardımcı olur. Her seçilen kaydı ayrıca inceleyin.\n")
    print("Kaynakta sürümü, lisans kanıtını, izinleri ve kişisel veri durumunu doğrulayın. "
          "Komutlarda hedefi, kapsamı, istisnaları ve belirsizliği kontrol edin. "
          "Yardım yanıtlarını ilgili makaleyle karşılaştırın. İncelenmemiş kayıtları boş bırakın.")
    for kind in ("corpus","holdout","sft"):
        index("sft-v4" if kind=="sft" else "english-200m-v1",kind)
