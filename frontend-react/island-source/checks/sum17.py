import re,glob,sys
for tag in ('before16','site6'):
    T={}; van=0
    for t in 'halden verity quill brack salt'.split():
        s=open(f'out17/{tag}-{t}-{sys.argv[1]}.txt',encoding='utf8').read()
        v=re.search(r'vanish mid-walk (\{.*?\})',s); van+=sum(map(int,re.findall(r':(\d+)',v.group(1)))) if v else 0
        for m in re.finditer(r'^  (.+?)\s+\d+ people\s+([\d.]+) at any moment',s,re.M):
            k=m.group(1); g='people into people' if k.startswith('person') else 'moving things' if 'something moving' in k else 'fence' if 'fence' in k else 'tree' if 'tree' in k else 'yard thing' if 'yard' in k else 'shop' if 'shop' in k else 'home' if 'home' in k else 'ground' if 'ground' in k else 'other'
            T[g]=T.get(g,0)+float(m.group(2))
    print(tag,'vanish',van,{k:round(v,2) for k,v in sorted(T.items(),key=lambda a:-a[1])},'solid total',round(sum(v for k,v in T.items() if k not in('people into people','ground')),2))
