# Draws what club-heard.js measured: dark = lost in the music, red = heard, yellow to white = clear, grey = wall, green = you.
import json,sys,numpy as np
from PIL import Image,ImageDraw
d=json.load(open(sys.argv[1])); key=sys.argv[3] if len(sys.argv)>3 else 'cells'; S=d['spots']; K=5; W,H=69*K,73*K; C=5; big=Image.new('RGB',(C*(W+8),-(-len(S)//C)*(H+22)),(12,12,14)); dr=ImageDraw.Draw(big)
def col(v):   # how far over the music: silent .. faint .. clear
    if v is None: return (58,58,64)
    st=[(-15,(10,10,24)),(0,(40,30,110)),(6,(190,60,90)),(15,(240,170,60)),(30,(255,250,215))]
    if v<=st[0][0]: return st[0][1]
    for (a,ca),(b,cb) in zip(st,st[1:]):
        if v<=b: t=(v-a)/(b-a); return tuple(int(p+(q-p)*t) for p,q in zip(ca,cb))
    return st[-1][1]
for i,s in enumerate(S):
    ox,oy=(i%C)*(W+8),(i//C)*(H+22)+18; A=s[key]
    for j,v in enumerate(A): x,z=j%69,j//69; dr.rectangle([ox+x*K,oy+z*K,ox+x*K+K-1,oy+z*K+K-1],fill=col(v))
    px,pz=ox+(s['p'][0]+38.5)*K,oy+(s['p'][2]+36.5)*K; dr.ellipse([px-4,pz-4,px+4,pz+4],fill=(80,255,140)); dr.text((ox+2,oy-15),f"{s['name']}  noise {s['noise']}",fill='white')
big.save(sys.argv[2]); 
for s in S:   # the worst steps: neighbours one metre apart
    A=np.array([np.nan if v is None else v for v in s[key]],float).reshape(73,69); A=np.maximum(A,-10); near=[(abs(a-b)) for a,b in ((A[:,1:],A[:,:-1]),(A[1:],A[:-1]))]
    st=np.concatenate([n[~np.isnan(n)] for n in near]); zz,xx=np.mgrid[-36:37,-38:31]; D=np.hypot(xx-s['p'][0],zz-s['p'][2]); m=~np.isnan(A); f=lambda r0,r1:(100*np.mean(A[m&(D>=r0)&(D<r1)]>3))
    lo=[np.minimum(a,b) for a,b in ((A[:,1:],A[:,:-1]),(A[1:],A[:-1]))]; edge=np.concatenate([n[(~np.isnan(n))&(l<8)] for n,l in zip(near,lo)])
    print(f"{s['name']:22s} heard (over 3 dB) within 5 m {f(0,5):3.0f}%  5-10 {f(5,10):3.0f}%  10-20 {f(10,20):3.0f}%  20-35 {f(20,35):3.0f}%   biggest step per metre {st.max():4.1f} dB, over 12 dB in {np.mean(st>12)*100:.1f}% of places; falling to faint: biggest {edge.max():4.1f}, over 10 dB in {np.sum(edge>10)} places")
