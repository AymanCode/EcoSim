"""Round 8 pack: what the town hall needs. For each town: weekly money in and out, hires, layoffs, lost homes, care, bad loans, the rules in force, and the AI leader's decisions in its own words.
A town recorded with an AI leader (rec9) is repacked whole; the others keep their people and shops and only gain the new readings."""
import json, sys, os, base64, zlib
S=os.path.abspath(sys.argv[1]).replace("\\","/"); OUT=S+"/site6"; sys.argv=[sys.argv[0],S,"rec2"]; sys.path.insert(0,S+"/tools"); import pack3 as K3, pack6 as K6
P0='window.ECO='; D=json.loads(open(OUT+'/data.js',encoding='utf8').read()[len(P0):].rstrip().rstrip(';')); ST=K3.ST
b64=lambda x: base64.b64encode(zlib.compress(bytes(x),9)).decode(); J=lambda p: json.load(open(p))
NAMES="halden verity quill brack salt L_fixed L_builder L_saver L_fire".split()
def whole(n,R):
    """people and shops of a new recording, through the same steps as before: same people in the same order"""
    old2=J(f"{S}/rec2/{n}.json"); ids=[h["id"] for h in old2["hh"]["1"]]; cat={f["name"]:f["sector"] for fs in R["firms"].values() for f in fs}
    hh={t:[dict(id=h[0],age=h[1],employer=h[2],isEmployed=h[3]=="w",canWork=h[3]!="o",cash=h[4],deposit=0,happiness=h[5]/100,health=h[6]/100,wage=h[7],rentArrears=h[8],monthlyRent=h[12],employerCategory=cat.get(h[2],"")) for h in H if h[0] in set(ids)] for t,H in R["hh"].items()}
    os.makedirs(S+"/rec9b",exist_ok=True); json.dump({**R,"hh":hh},open(f"{S}/rec9b/{n}.json","w")); json.dump(R,open(f"{S}/rec9b/full-{n}.json","w"))
    pk=K3.pack; ld=K6.json.load
    K3.pack=lambda m: (setattr(K3,"REC","rec9b"),pk(m))[1]; real=open
    # pack6 reads rec6 and rec2; point both at the new recording
    import builtins; def_open=builtins.open
    def op(p,*a,**k):
        q=str(p).replace("\\","/")
        if q==f"{S}/rec6/{n}.json": p=f"{S}/rec9b/full-{n}.json"
        elif q==f"{S}/rec2/{n}.json": p=f"{S}/rec9b/full-{n}.json"
        return def_open(p,*a,**k)
    builtins.open=op
    try: t,F=K6.town(n)
    finally: builtins.open=def_open; K3.pack=pk; K3.REC="rec2"
    maps=[{h[0]:h for h in R['hh'][str(k)]} for k in ST]; W=bytearray(); O=bytearray()
    for q in F['ids']:
        a=c=0
        for m in maps:
            h=m.get(q); w,o=(0,0) if h is None else (min(255,h[7] if h[3]=='w' else 0),min(255,(h[8]+1)//2)); W.append((w-a)&255); O.append((o-c)&255); a,c=w,o
    F['w']=b64(W); F['o']=b64(O); rows=[{x['id']:x for x in R['firms'][str(k)]} for k in ST]
    for g in t['firms']:
        g['pr']=[]; g['pf']=[]
        for j in range(len(g['st'])):
            x=rows[g['from_']+j].get(g['id']); g['pr'].append(round(x['price'],2) if x else 0); g['pf'].append(round(x['lastProfit']) if x else 0)
    open(f"{OUT}/town-{n}.js","w",encoding="utf8").write(f"window.FOLK=window.FOLK||{{}};FOLK['{n}']="+json.dumps(F,separators=(",",":"))+";"); return t
LV=K3.DEF.keys()|{"investment_tax_rate","food_credit_weekly_budget","surplus_distribution","technology_spending","sector_subsidy_target","sector_subsidy_level","price_stabilization_target","bailout_policy","bailout_target"}
for n in NAMES:
    p=f"{S}/rec9/{n}.json"; new=os.path.exists(p) and os.path.getsize(p)>0; R=J(p) if new else J(f"{S}/rec2/{n}.json"); ai=new and bool(R["leader"])
    if new: D[n]=whole(n,R)
    t=D[n]; C=R["cur"]; F=R["flow"]; Q=R["counts"]; i=lambda v:int(round(v or 0)); full=R if new else J(f"{S}/rec6/{n}.json")
    # the simulator counts a home as behind on rent for a fraction of a cent, so homes that really owe are counted from the households themselves
    owe=[sum(1 for h in full["hh"][str(k)] if h[8]>=1) for k in ST]; N=t["n"]
    if new: t["w"]["late"]=R["late"]; t["w"]["out"]=R["jobless"]; assert len(R["late"])==len(R["jobless"])==260
    else:
        late=[]
        for w in range(1,261):
            a=max(j for j,x in enumerate(ST) if x<=w); b=min(a+1,65); u=0 if a==b else (w-ST[a])/(ST[b]-ST[a]); late.append(round(owe[a]*(1-u)+owe[b]*u,1))
        t["w"]["late"]=late
    t["g"]=dict(inc=[i(c["townHallIncome"]) for c in C],sup=[i(c["familySupportPaid"]) for c in C],hired=[c["hired"] for c in Q],laid=[c["laidOff"] for c in Q],out=[i(f["rent"]["evictions_this_tick"]) for f in F],no=[i(f["care"]["funding_denials"])+c["careDenied"] for f,c in zip(F,Q)],seen=[c["careCompleted"] for c in Q],bad=[c["loanDefaults"] for c in Q],debt=[i(f.get("debt")) for f in F])
    t["loan"]=[[e["tick"],e["firmId"],i(e.get("value"))] for e in R["events"] if e["type"]=="loan_default" and e.get("firmId") is not None]
    t["shock"]=[[e["tick"],e["text"],round(e.get("value") or 0,2)] for e in R["events"] if e["type"]=="shock"]
    if ai:
        # read by hand against what the simulator applied: the weeks its words and its action disagree
        ODD={("halden",171):("minimum wage","Its words and its action differ. It wrote about the minimum wage, but it paid for roads and tools."),("halden",249):("lifting community support","Its words and its action differ. It wrote that it was lifting community support, but it cut it."),("verity",67):("ease the benefit","Its words and its action differ. It wrote that it would ease the benefit, but it raised it.")}
        clean=lambda q:{k:v for k,v in q.items() if k in LV}
        t["pt"]=[[w,clean(q)] for w,q in R["pol"]]; t["pol"]={**t["pol"],**{k:v for k,v in clean(R["pol"][-1][1]).items() if k in K3.DEF}}
        t["ai"]=[dict(t=d["appliedTick"],s=d["snapshotTick"],why=d["rationale"],ok=bool(d["parse_ok"]),ch=[[k,(d["current_policy_before"] or {}).get(k),v] for k,v in (d["decisions"] or {}).items()]) for d in R["dec"]]
        for d in t["ai"]:
            if (n,d["t"]) in ODD: need,say=ODD[(n,d["t"])]; assert need in d["why"],(n,d["t"],d["why"]); d["odd"]=say
    print(n,"new" if new else "OLD","AI leader" if ai else "fixed rules","behind on rent, most",max(t["w"]["late"]),"weeks where homes were lost with nobody behind the week before",sum(1 for w in range(13,260) if t["g"]["out"][w] and not t["w"]["late"][w-1]),"lost homes",sum(t["g"]["out"]),"money at the end",t["w"]["hall"][-1],"debt",max(t["g"]["debt"]),"loans",len(t["loan"]),len(t.get("ai",[])),"decisions",flush=True)
open(OUT+"/data.js","w",encoding="utf8").write(P0+json.dumps(D,separators=(",",":"),ensure_ascii=False)+";"); print("data.js",os.path.getsize(OUT+"/data.js")//1024,"kB")
