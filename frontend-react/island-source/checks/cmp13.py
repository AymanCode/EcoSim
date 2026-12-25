import sys
from PIL import Image, ImageChops
A,B=sys.argv[1:3]; W=Image.new('RGB',(4*3*200,3*433),'white')
for i in range(12):
    a=Image.open(f'shots/sm-{A}-{i}.png').convert('RGB');b=Image.open(f'shots/sm-{B}-{i}.png').convert('RGB');d=ImageChops.difference(a,b); g=d.convert('L'); print(i,sum(g.histogram()[30:]),g.point(lambda v:255 if v>30 else 0).getbbox()); d=d.point(lambda v:min(255,v*4))
    for j,m in enumerate((a,b,d)): W.paste(m.resize((198,428)),((i%4)*600+j*200,(i//4)*433))
W.save('shots/sm-cmp.png')
