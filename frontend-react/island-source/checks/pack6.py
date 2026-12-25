"""Everyone in every town. One byte per person per reading for each of: who employs them, health, mood; two for savings. Stored as change since the last reading, so it packs small."""
import json, sys, os, re, base64, zlib
S=sys.argv[1]; sys.argv=[sys.argv[0],S,"rec2"]; sys.path.insert(0,S+"/tools"); import pack3 as K3
ST=K3.ST; OUT=S+"/site6"
def town(n):
    old=K3.pack(n); R=json.load(open(f"{S}/rec6/{n}.json")); same=json.dumps(R["cur"])==json.dumps(json.load(open(f"{S}/rec2/{n}.json"))["cur"])
    if not same: R2=json.load(open(f"{S}/rec2/{n}.json")); diff=[k for k in R["cur"][0] if any(a.get(k)!=b.get(k) for a,b in zip(R["cur"],R2["cur"]))]; print("  ",n,"differs from the earlier recording in",diff[:6])
    HH=R["hh"]; ids=[h[0] for h in HH["1"]]; first=[h["id"] for h in old["hh"]]; ids=first+[i for i in ids if i not in set(first)]; N=len(ids); fid={}
    for fs in R["firms"].values():
        for f in fs: fid[f["name"]]=f["id"]
    maps=[{h[0]:h for h in HH[str(t)]} for t in ST]; F=[f["id"] for f in old["firms"]]; pos={f:i for i,f in enumerate(F)}; miss=0
    J=bytearray(); E=bytearray(); M=bytearray(); Cl=bytearray(); Ch=bytearray(); X=bytearray(); homeless=[0]*len(ST); staff={}
    for i in ids:
        pj=pe=pm=0; pc=0; px=0
        for k,m in enumerate(maps):
            h=m.get(i)
            if h is None: j,e,mo,c,x=253,0,0,0,0
            else:
                j=pos.get(fid.get(h[2]),252) if h[3]=="w" else 255 if h[3]=="l" else 254; miss+=j==252; e,mo,c=h[6],h[5],max(0,min(65535,h[4])); x=(0 if h[9] else 1)|(2 if h[10] else 0)|(4 if h[8]>0 else 0); homeless[k]+=0 if h[9] else 1
                if j<250: staff[(k,j)]=staff.get((k,j),0)+1
            J.append((j-pj)&255); E.append((e-pe)&255); M.append((mo-pm)&255); d=(c-pc)&65535; Cl.append(d&255); Ch.append(d>>8); X.append((x-px)&255); pj,pe,pm,pc,px=j,e,mo,c,x
    # checks against the town's own readings
    cur=R["cur"]; hd=max(abs(homeless[k]-cur[t-1]["homelessHouseholds"]) for k,t in enumerate(ST)); sd=0
    for f_i,f in enumerate(old["firms"]):
        for q,st in enumerate(f["st"]):
            k=f["from_"]+q
            if f["z"][q]!="x": sd=max(sd,abs(staff.get((k,f_i),0)-st))
    ages=[maps[0][i][1] for i in ids]; rent=[maps[-1][i][12] if i in maps[-1] else 0 for i in ids]; W=old["w"]; per=100/N
    def at(k):
        v=sorted(maps[k][i][4] for i in ids if i in maps[k]); s=[maps[k][i][3] if i in maps[k] else "x" for i in ids]; tot=sum(max(0,x) for x in v) or 1
        return dict(mid=v[len(v)//2],lo=v[len(v)//10],hi=v[len(v)*9//10],top=100*sum(v[-(len(v)//10):])/tot,bot=100*sum(max(0,x) for x in v[:len(v)//2])/tot,out=s.count("l")*per,work=s.count("w")*per,ill=s.count("o")*per)
    A=[at(k) for k in range(len(ST))]
    for key in A[0]:
        o=[]
        for t in range(1,len(cur)+1):
            i=max(j for j,x in enumerate(ST) if x<=t); j=min(i+1,len(ST)-1); u=0 if i==j else (t-ST[i])/(ST[j]-ST[i]); o.append(round(A[i][key]*(1-u)+A[j][key]*u,1 if key in("top","bot","out","work","ill") else None))
        W[key]=o
    b=lambda x: base64.b64encode(zlib.compress(bytes(x),9)).decode()
    raw=dict(j=J,e=E,m=M,cl=Cl,ch=Ch,x=X); P=dict(ids=ids,ages=ages,rent=rent,**{k:b(v) for k,v in raw.items()}); size={k:len(zlib.compress(bytes(v),9)) for k,v in raw.items()}
    old.pop("hh"); old["pk"]=1; print(n,"people",N,"same towns" if same else "DIFFERENT","| no home vs town reading, worst gap",hd,"| staff vs shop reading, worst gap",sd,"| unknown employer",miss,"| kB",{k:round(v/1024) for k,v in size.items()},"sum",round(sum(size.values())/1024),flush=True); return old,P
if __name__=="__main__":
    ns=[f[:-5] for f in sorted(os.listdir(S+"/rec6")) if f.endswith(".json")]
    if os.environ.get("ONLY"): ns=os.environ["ONLY"].split(",")
    D={}
    for n in ns:
        d,P=town(n); D[n]=d; open(f"{OUT}/town-{n}.js","w",encoding="utf8").write(f"window.FOLK=window.FOLK||{{}};FOLK['{n}']="+json.dumps(P,separators=(",",":"))+";")
    if not os.environ.get("ONLY"): open(OUT+"/data.js","w",encoding="utf8").write("window.ECO="+json.dumps(D,separators=(",",":"),ensure_ascii=False)+";"); print("data.js",os.path.getsize(OUT+"/data.js")//1024,"kB", {n:os.path.getsize(f"{OUT}/town-{n}.js")//1024 for n in ns})
