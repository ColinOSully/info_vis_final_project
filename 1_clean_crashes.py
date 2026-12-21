"""Builds the D3-ready files from the Taipei A1/A2 crash CSVs.
Needs: pip install pandas shapely holidays ; npm pack taiwan-atlas (for towns-10t.json)
Usage: python build.py <folder with the CSVs> <path to towns-10t.json>
"""
import pandas as pd,json,os,sys,glob,holidays,datetime as dt
from shapely.geometry import shape,Point,mapping
from shapely.geometry.polygon import orient
SRC,TOWNS=sys.argv[1],sys.argv[2]
n=lambda s:pd.to_numeric(s,errors='coerce')
# 1. One row per crash: files list every person involved, so keep person no. 1
out=[]
for y in(111,112,113,114):
    d=pd.read_csv(glob.glob(f'{SRC}/*{y}*.csv')[0],dtype=str,encoding='utf-8-sig'); d.columns=d.columns.str.strip()
    d=d[n(d['當事人序號'])==1]
    out.append(pd.DataFrame(dict(year=n(d['發生年度'])+1911,month=n(d['發生月']),day=n(d['發生日']),hour=n(d['發生時-Hours']),minute=n(d['發生分']),
      zh=d['區序'].str.strip().str[2:],deaths24=n(d['死亡人數']),injuries=n(d['受傷人數']),w=n(d['天候']),lon=n(d['座標-X']),lat=n(d['座標-Y']),addr=d['肇事地點'])))
c=pd.concat(out,ignore_index=True)
k=['year','month','day','hour','minute','zh','lon','lat','addr']
c=c.sort_values('deaths24',kind='stable',na_position='last').drop_duplicates(k).sort_index()   # drops one double entry (2023-05-10)
c['date']=pd.to_datetime(c[['year','month','day']])
# 2. District polygons from TopoJSON
t=json.load(open(TOWNS)); s,tr=t['transform']['scale'],t['transform']['translate']
tp=[x for x in t['objects']['towns']['geometries'] if x['properties'].get('COUNTYNAME')=='台北市']
def arc(i):
    a=t['arcs'][~i if i<0 else i]; X=Y=0;r=[]
    for dx,dy in a: X+=dx;Y+=dy;r.append((X*s[0]+tr[0],Y*s[1]+tr[1]))
    return r[::-1] if i<0 else r
def ring(R):
    o=[]
    for i in R: p=arc(i); o+=p[1:] if o else p
    return o
P={}
for x in tp:
    polys=[x['arcs']] if x['type']=='Polygon' else x['arcs']
    P[x['properties']['TOWNNAME']]=shape(dict(type='MultiPolygon',coordinates=[[ring(r) for r in p] for p in polys])).buffer(0)
O='taipei_crash_data'; os.makedirs(O,exist_ok=True)
EN={x['properties']['TOWNNAME']:x['properties']['TOWNENG'].replace(' District','') for x in tp}
# calendar
rows=[]
for y in(2022,2023,2024,2025):
    h=holidays.TW(years=y,language='zh_TW'); ww=set(h.weekend_workdays)
    d=dt.date(y,1,1)
    while d.year==y:
        t_='holiday' if d in h else 'workday' if (d.weekday()<5 or d in ww) else 'weekend'
        rows.append((d,y,d.month,d.isoweekday(),t_,int(d in ww),h.get(d,''))); d+=dt.timedelta(1)
cal=pd.DataFrame(rows,columns=['date','year','month','dow','daytype','makeup_workday','holiday_name'])
off=cal.daytype!='workday'; run=(off!=off.shift()).cumsum(); cal['break_len']=off.groupby(run).transform('size').where(off,0)
cal['date']=pd.to_datetime(cal.date)
# location quality
ph=((c.lon-121.518357).abs()<2e-6)&((c.lat-25.048473).abs()<2e-6)
dist=pd.Series([None if pd.isna(r.lon) else P[r.zh].distance(Point(r.lon,r.lat))*111000 for r in c.itertuples()],index=c.index,dtype=float)
c['geo_ok']=(~(ph|c.lon.isna()|(dist>300))).astype(int)
c.loc[c.geo_ok==0,['lon','lat']]=None
c=c.merge(cal[['date','dow','daytype']],on='date'); c['district']=c.zh.map(EN)
c['weather']=c.w.map({8:'clear',7:'cloudy',6:'rain'}).fillna('other')
c['severity']=(c.deaths24>0).map({True:'A1',False:'A2'})
c['datetime']=c.date.dt.strftime('%Y-%m-%d')+'T'+c.hour.astype(int).map('{:02d}'.format)+':'+c.minute.astype(int).map('{:02d}'.format)
c=c.sort_values('datetime',kind='stable'); c['deaths']=c.deaths24.fillna(0).astype(int); c['injuries']=c.injuries.fillna(0).astype(int)
c['hour']=c.hour.astype(int); c['lon']=c.lon.round(5); c['lat']=c.lat.round(5)
cols=['datetime','year','month','dow','hour','daytype','district','severity','deaths','injuries','weather','lon','lat','geo_ok']
m=c[c.year>=2023]; m[cols].to_csv(f'{O}/crashes_2023_2025.csv',index=False); c[c.year==2022][cols].to_csv(f'{O}/crashes_2022_optional.csv',index=False)
cc=cal[cal.year>=2023].copy(); cc['date']=cc.date.dt.strftime('%Y-%m-%d'); cc.to_csv(f'{O}/calendar.csv',index=False)
m.groupby(['year','district','daytype','dow','hour']).size().rename('crashes').reset_index().to_csv(f'{O}/crashes_by_hour.csv',index=False)
dd=m.assign(date=m.date.dt.strftime('%Y-%m-%d')).pivot_table(index='date',columns='district',values='hour',aggfunc='size',fill_value=0).reindex(cc.date,fill_value=0); dd.to_csv(f'{O}/daily_by_district.csv')
PDF={'大同':(2869,2909,3456),'萬華':(2863,2994,3030),'中山':(7370,6782,7988),'大安':(5092,5190,5812),'中正':(4597,4560,4651),'松山':(2677,2602,2881),'信義':(4134,4041,4191),'士林':(4455,4302,4784),'北投':(3219,2648,3138),'文山':(3053,2836,2934),'南港':(1691,1609,2015),'內湖':(5027,4920,5199)}
A=m.groupby(['zh','year']).size()
r=[(EN[z+'區'],z+'區',y,p[i],A[(z+'區',y)],p[i]-A[(z+'區',y)]) for z,p in PDF.items() for i,y in enumerate((2023,2024,2025))]
dy=pd.DataFrame(r,columns=['district','district_zh','year','all_crashes_report','injury_or_fatal','property_only_est']); dy.to_csv(f'{O}/district_year.csv',index=False)
fc=dict(type='FeatureCollection',features=[])
for z,g_ in P.items():
    ps=[orient(q,-1) for q in (g_.geoms if g_.geom_type=='MultiPolygon' else [g_])]   # clockwise exteriors, as d3-geo expects
    geom=mapping(ps[0]) if len(ps)==1 else dict(type='MultiPolygon',coordinates=[mapping(q)['coordinates'] for q in ps])
    fc['features'].append(dict(type='Feature',id=EN[z],properties=dict(district=EN[z],district_zh=z),geometry=json.loads(json.dumps(geom),parse_float=lambda s:round(float(s),5))))
json.dump(fc,open(f'{O}/taipei_districts.geojson','w'),ensure_ascii=False,separators=(',',':'))
