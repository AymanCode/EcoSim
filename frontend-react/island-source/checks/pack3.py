"""Pack recordings into one compact data.js used by all four mockups."""
import json, sys, os, re
S=sys.argv[1]; REC=sys.argv[2] if len(sys.argv)>2 else "rec2"; ST=[1]+list(range(4,261,4))
FN=re.findall(r"'([^']+)'", open(S+"/eco/frontend-react/src/next/names.js",encoding="utf8").read().split("FIRST_NAMES = [")[1].split("]")[0])
PL=['Harbor','Riverside','Oak','Elm Street','Northside','Hillcrest','Maple','Cedar','Lakeside','Union','Bridge','Mill Lane','Station','Parkview','Old Town','Southgate']
TR=dict(Food=['Grocers','Bakery','Market','Deli','Pantry','Fresh Foods'],Housing=['Homes','Rentals','Lettings','Builders','Properties','Housing'],Services=['Garage','Laundry','Repairs','Salon','Print Shop','Couriers'],Healthcare=['Clinic','Medical','Pharmacy','Dental','Health Centre','Care'],PublicWorks=['Works Crew','Works Depot','Roads Team','Parks Crew','Repair Crew','Builders Yard'])
def names(sec):
    t=TR.get(sec) or ['Trading','Supply Co.','Works','Goods','Company','Exchange']
    return [f"{PL[k%16]} {t[(5*(k//16)+k%16)%6]}" for k in range(96)]
def fname(f):
    n=f.get("name") or ""; sec=f.get("sector") or next((s for s in TR if n.replace("Baseline","").startswith(s)),"Other")
    if f.get("isBaseline") or n.startswith("Baseline"): return f"Town {'Public Works' if sec=='PublicWorks' else sec} Co-op"
    return names(sec)[(int(f["id"])*7+3)%96]
DEF=dict(wage_tax_rate=.15,profit_tax_rate=.2,benefit_level="neutral",minimum_wage_policy="neutral",public_works="off",food_credit_policy="off",rent_stabilization_level="off",price_stabilization_level="off",bailout_budget=0,social_spending="medium",infrastructure_spending="none")
r=lambda v,d=0:(None if v is None else (round(v) if d==0 else round(v,d)))
def pack(n):
    R=json.load(open(f"{S}/{REC}/{n}.json")); C=R["cur"]; F=R["flow"]; N=C[0]["householdsTotal"]
    W=dict(out=[r(c["peopleOutOfWorkPer100"],1) for c in C],pay=[r(c["typicalWeeklyPay"],1) for c in C],mood=[r(c["happiness"],1) for c in C],
      food=[r(c["foodSpendPerHousehold"],1) for c in C],pf=[r(c["priceFood"],2) for c in C],ph=[r(c["priceHousing"],2) for c in C],ps=[r(c["priceServices"],2) for c in C],hall=[r(c["townHallCash"]) for c in C],
      sales=[r(c["salesExceptRentThisWeek"]/N,1) for c in C],
      open=[c["firmsOpen"] for c in C],weak=[c["firmsStruggling"] for c in C],nohome=[r(c["homelessHouseholds"]) for c in C],
      wages=[r(f["inc"]["ordinary_net"]/N,1) for f in F],wtax=[r(f["inc"]["ordinary_tax"]/N,1) for f in F],tax=[r(c["townHallIncome"]/N,1) for c in C],
      help=[r(c["familySupportPaid"]/N,1) for c in C],rent=[r((f["rent"]["current_paid"]+f["rent"]["arrears_paid"])/N,1) for f in F],late=[f["rent"]["households_in_arrears"] for f in F],
      card=[r(((f["fiscal"] or {}).get("food_credit") or {}).get("issued",0)/N,2) if isinstance(((f["fiscal"] or {}).get("food_credit") or {}).get("issued",0),(int,float)) else 0 for f in F])
    ids=[h["id"] for h in R["hh"]["1"]]; H=[]
    ID={f['name']:f['id'] for fs in R['firms'].values() for f in fs}
    for i in ids:
        row=[next((h for h in R["hh"][str(t)] if h["id"]==i),None) for t in ST]
        code=lambda h:"x" if h is None else ("w" if h["isEmployed"] else ("l" if h["canWork"] else "o")) if "isEmployed" in h else ("w" if h["wage"] and h["wage"]>0 and h["employer"]!="Unemployed" else ("l" if h["canWork"] else "o"))
        H.append(dict(id=i,name=FN[(i*37+11)%len(FN)],age=row[0]["age"],s="".join(code(h) for h in row),c=[r(h["cash"]+(h.get("deposit") or 0)) if h else 0 for h in row],m=[r(100*h["happiness"]) if h else 0 for h in row],w=[r(h["wage"]) if h else 0 for h in row],
            sec="".join(({"Food":"f","Housing":"h","Services":"s","Healthcare":"c","PublicWorks":"p"}.get(h["employerCategory"] or "","-")) if h else "-" for h in row),late=[r(h["rentArrears"]) if h else 0 for h in row],he=[r(100*h["health"]) if h else 0 for h in row],j=[ID.get(h["employer"],0) if h and h["isEmployed"] else 0 for h in row],rent=r(row[-1]["monthlyRent"]) if row[-1] else 0))
    firms={}
    for k,t in enumerate(ST):
        for f in R["firms"][str(t)]:
            q=firms.setdefault(f["id"],dict(id=f["id"],n=fname(f),k=f["sector"],from_=k,st=[],cash=[],rv=[],z="",b=1 if (f.get("isBaseline") or (f.get("name") or "").startswith("Baseline")) else 0))
            while len(q["st"])<k-q["from_"]: q["st"].append(0);q["cash"].append(0);q["rv"].append(0);q["z"]+="x"
            q["st"].append(f["staff"]);q["cash"].append(r(f["cash"]));q["rv"].append(r(f["lastRevenue"] or 0));q["z"]+={"struggling":"s","growing":"g"}.get(f["state"],"y")
    E=[]
    for e in R["events"]:
        if e["type"] in("firm_opened","firm_closed"):
            E.append([e["tick"],"open" if e["type"]=="firm_opened" else "close",fname(dict(id=e["firmId"],name=e["firmName"],sector=e.get("sector"))),(R["closed"].get(str(e["firmId"])) or {}).get("lastStaff") if e["type"]=="firm_closed" else e["value"]])
        elif e["type"]=="policy_changed": E.append([e["tick"],"rule",e["text"]])
    def at(k):
        v=sorted(h["c"][k] for h in H); tot=sum(v) or 1
        return dict(mid=(v[49]+v[50])/2,lo=v[9],hi=v[89],top=100*sum(v[-10:])/tot,bot=100*sum(v[:50])/tot)
    # work readings use the same 100 people everywhere, so every mockup shows the same number
    A=[dict(at(k),out=sum(h["s"][k]=="l" for h in H),work=sum(h["s"][k]=="w" for h in H),ill=sum(h["s"][k]=="o" for h in H)) for k in range(len(ST))]
    for key in ("mid","lo","hi","top","bot","out","work","ill"):
        o=[]
        for t in range(1,len(C)+1):
            i=max(j for j,x in enumerate(ST) if x<=t); j=min(i+1,len(ST)-1); u=0 if i==j else (t-ST[i])/(ST[j]-ST[i])
            o.append(r(A[i][key]*(1-u)+A[j][key]*u,1 if key in("top","bot","out","work","ill") else 0))
        W[key]=o
    return dict(id=n,n=N,seed=R["setup"]["seed"],pol={**DEF,**(R["setup"].get("initial_policy") or {})},w=W,hh=H,firms=list(firms.values()),ev=E,rec=[dict(t=x.get("effectiveTick"),a=x.get("applied"),r=x.get("rejected")) for x in R["receipts"]])
if __name__=="__main__":
    ns=[f[:-5] for f in os.listdir(S+"/"+REC) if f.endswith(".json")]
    D={n:pack(n) for n in ns}
    open(S+"/site3/data.js","w",encoding="utf8").write("window.ECO="+json.dumps(D,separators=(",",":"),ensure_ascii=False)+";")
    print({n:(d["n"],len(d["hh"]),len(d["firms"])) for n,d in D.items()}, os.path.getsize(S+"/site3/data.js"))
