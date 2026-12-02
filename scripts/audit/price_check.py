import sqlite3, sys, json, time, random, urllib.request, urllib.parse, statistics
db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
random.seed(42)
rows = db.execute("""select c.Unique_ID,c.Name,c.Set_ID,c.Set_Num,c.Card_Num,c.Rarity,p.usd,p.usd_foil
  from lorcana_cards c join lorcana_card_prices p on p.card_id=c.Unique_ID""").fetchall()
by = {}
for r in rows: by.setdefault((r[5], r[2]=='11', r[3] is None), []).append(r)
sample = []
# stratify: a few per rarity, plus set 11 and promos
for key in sorted(by, key=str):
    sample += random.sample(by[key], min(2, len(by[key])))
sample = random.sample(sample, min(30, len(sample)))
def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "card-price-audit/1.0"})
    with urllib.request.urlopen(req, timeout=15) as r: return json.load(r)
out = []
for uid,name,sid,snum,cnum,rar,usd,foil in sample:
    time.sleep(0.2)
    live=None; how=""
    try:
        if snum and cnum:
            live = get(f"https://api.lorcast.com/v0/cards/{snum}/{cnum}"); how="direct"
        else:
            base,_,ver = name.partition(" - ")
            q = f'name:"{base}"' + (f' version:"{ver}"' if ver else "")
            res = get("https://api.lorcast.com/v0/cards/search?" + urllib.parse.urlencode({"q":q,"unique":"prints"}))["results"]
            live = res[0] if res else None; how=f"search({len(res)})"
    except Exception as e: how=f"ERR {e}"
    lname = f"{live['name']} - {live['version']}" if live and live.get('version') else (live or {}).get('name')
    lp = (live or {}).get("prices") or {}
    lusd = float(lp["usd"]) if lp.get("usd") else None
    lfoil = float(lp["usd_foil"]) if lp.get("usd_foil") else None
    # the app's own toPricePayload rule: enchanted -> foil first
    app_live = (lfoil or lusd) if rar=="Enchanted" else (lusd or lfoil)
    out.append(dict(uid=uid, name=name, rarity=rar, how=how, name_match=(lname or "").lower()==name.lower(), live_name=lname,
                    stored=usd, stored_foil=foil, live=app_live))
ok=[o for o in out if o["stored"] is not None and o["live"]]
for o in out:
    d = (o["live"]-o["stored"])/o["stored"]*100 if o["stored"] and o["live"] else None
    print(f'{o["uid"]:10} {o["rarity"][:9]:9} {o["how"]:10} match={str(o["name_match"])[0]} stored={o["stored"]} live={o["live"]} ' + (f'{d:+.0f}%' if d is not None else '') + ('' if o["name_match"] else f'  !! live="{o["live_name"]}" db="{o["name"]}"'))
devs=[abs(o["live"]-o["stored"])/o["stored"]*100 for o in ok]
print(f"\nsampled={len(out)} comparable={len(ok)} name_mismatch={sum(not o['name_match'] for o in out)} stored_null_but_live_has_price={sum(o['stored'] is None and bool(o['live']) for o in out)}")
if devs: print(f"abs % drift: median={statistics.median(devs):.1f} mean={statistics.mean(devs):.1f} >20%: {sum(d>20 for d in devs)} >50%: {sum(d>50 for d in devs)}")
json.dump(out, open(sys.argv[2],"w"), indent=1)
