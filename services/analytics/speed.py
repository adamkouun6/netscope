import duckdb,json,shapely as sh,numpy as np,sys,time
from pathlib import Path
root=Path(sys.argv[1] if len(sys.argv)>1 else 'test-results')
load=lambda p:json.loads((Path(__file__).parent/p).read_text(encoding='utf8'))
cities=load('cities.json')
ua=[(f['properties']['shapeISO'],sh.geometry.shape(f['geometry'])) for f in load('ua-shapes.json')['features']]
countries=[(code,sh.geometry.shape(geom)) for code,geom in load('globe.json') if code!='UA']
names=[k for k,g in ua+countries]
polys=[g for k,g in ua+countries]
sh.prepare(polys)
for mode in ['mobile','fixed']:
    path=root/(mode+(sys.argv[2] if len(sys.argv)>2 else '')+'.parquet')
    for i in range(1):
        try:
            r=duckdb.sql(f"select tile_x,tile_y,tests,avg_d_kbps,avg_u_kbps,avg_lat_ms from read_parquet('{path.as_posix()}') where tests>0 and avg_d_kbps is not null and avg_u_kbps is not null and avg_lat_ms is not null")
            data=r.fetchnumpy()
            break
        except Exception as e:
            if 'fetchnumpy' in str(e):raise
            if i==0:print(e,flush=True)
            raise
    x,y,n,d,u,l=[data[k] for k in r.columns]
    print(mode,len(n),flush=True)
    counts={}
    def add(code,idx):
        if not len(idx):return
        t=n[idx]
        a=np.array([t.sum(),np.dot(d[idx],t),np.dot(u[idx],t),np.dot(l[idx],t)])
        counts[code]=counts.get(code,0)+a
    for offset in range(0,len(n),100000):
        chunk=slice(offset,offset+100000)

        slots=np.full(len(x[chunk]),len(names),dtype=np.int32)
        xx,yy=x[chunk],y[chunk]
        for j,g in enumerate(polys):
            a,b,c,h=g.bounds
            if xx.min()>c or xx.max()<a or yy.min()>h or yy.max()<b:continue
            idx=np.flatnonzero((xx>=a)&(xx<=c)&(yy>=b)&(yy<=h)&(slots==len(names)))
            if len(idx):slots[idx[sh.contains_xy(g,xx[idx],yy[idx])]]=j
        for j in np.unique(slots):
            if j==len(names):continue
            idx=np.flatnonzero(slots==j)+offset
            add(names[j],idx)
            if j<len(ua):
                add('UA',idx)
                for city,(lon,lat) in cities.items():
                    dist=((x[idx]-lon)*111.2*np.cos(np.radians(lat)))**2+((y[idx]-lat)*111.2)**2
                    add(city,idx[dist<=100])
    output={k:[int(a),round(b/a/1000,2),round(c/a/1000,2),round(e/a,1)] for k,(a,b,c,e) in counts.items()}
    print(mode,output.get('UA'),len(output),flush=True)
    (root/(path.stem+'-ready.json')).write_text(json.dumps(output))


