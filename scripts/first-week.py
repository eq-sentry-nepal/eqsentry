"""Run python3 scripts/first-week.py CACHE > data/first-week.json from repo root.
Use the USGS product history, including deletions. The final catalogue is
kept separate from model inputs. Requires Python 3.10+ and curl.
"""
import runpy
import xml.etree.ElementTree as ET
import json,datetime as dt,sys,os,pathlib,subprocess
from concurrent.futures import ThreadPoolExecutor
cache=pathlib.Path(sys.argv[1])
cache.mkdir(exist_ok=True,parents=True)
base='https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&'
hour=3600000
def get(name,url):
    f=cache/name
    if not f.exists() or f.stat().st_size<120:
        part=str(f)+'.part'
        subprocess.run(['curl','-fsSL','--retry','2','--max-time','90',url,'-o',part],check=True)
        os.replace(part,f)
    return f
def event(code):
    return json.loads(get(code+'.json',base+'eventid='+code+'&includesuperseded=true').read_bytes())['properties']['products']
def ms(t):
    instant=dt.datetime.fromisoformat(t.replace('Z','+00:00'))
    if not instant.tzinfo:instant=instant.replace(tzinfo=dt.timezone.utc)
    return round(instant.timestamp()*1000)
def iso(t):
    return dt.datetime.fromtimestamp(t/1000,dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S')
def origins(products):
    return sorted([a for a in products.get('origin',[]) if a['source']=='us'],key=lambda a:a['updateTime'])
def fetchgrid(a):
    file=a['contents']['download/grid.xml']
    path=get(str(a['updateTime'])+'.xml',file['url'])
    assert path.stat().st_size==file['length'],path
    return path
def query(p,start):
    return base+f"starttime={iso(start-600000)}&endtime={iso(start+168*hour+600000)}&latitude={p['latitude']}&longitude={p['longitude']}&maxradiuskm=320&orderby=time-asc&includedeleted=true"
sets=json.load(open('data/ruptures.json'))+json.load(open('data/nepal-replays.json'))['sequences']

sample=runpy.run_path('scripts/trigger-inputs.py')['sample_grid']
names=[('Kashmir','कश्मीर'),('Dingri','दिङ्ग्री'),('Gorkha','गोरखा'),('Chamoli','चमोली')]

def version(a):
    p=a['properties']
    if a['status']=='DELETE':
        return [a['updateTime'],a['indexTime']]
    assert a['status']=='UPDATE'
    return [a['updateTime'],ms(p['eventtime']),float(p['magnitude']),float(p['longitude']),float(p['latitude']),a['indexTime']]

def revisions(code):
    return [version(a) for a in origins(event(code)) if a['code']==code]

def prepare(index,s):
    code=s['rows'][0][0]
    name,ne=names[index] if index<4 else (s['name'],s['ne'])
    p=event(code)
    maps=sorted(p['shakemap'],key=lambda a:a['updateTime'])
    out=dict(id=code,name=name,ne=ne,year=iso(s['rows'][0][1])[:4],earliest=maps[0]['updateTime'])
    out['indexed']=min(max(a['updateTime'],a['indexTime']) for a in maps)
    if out['indexed']>=s['rows'][0][1]+168*hour:
        return out
    first=min((a for a in origins(p) if a['code']==code),key=lambda a:max(a['indexTime'],a['updateTime']))
    start=ms(first['properties']['eventtime'])
    end=start+168*hour
    url=query(first['properties'],start)
    # Padded discovery only. No present-day magnitude filter on input candidates.
    ids=[v['id'] for v in json.loads(get(code+'-ids.json',url).read_bytes())['features']]
    assert code in ids
    with ThreadPoolExecutor(4) as pool:
        changes={i:[v for v in a if max(v[0],v[-1])<end] for i,a in zip(ids,pool.map(revisions,ids))}
    changes={k:v for k,v in changes.items() if v}
    # Ground truth only, from the same reviewed 250 km catalogue as the weekly test.
    targets=[[r[0],r[1],r[2],r[4],r[5]] for r in s['rows']
             if r[0]!=code and start<r[1]<end and r[2]>=4.5]
    grids={}
    # Only pack fields for hours with an outcome. No target information
    # determines the input revision, interpolation centre or model weights.
    for h in sorted({(t[1]-start)//hour for t in targets}):
        cutoff=start+h*hour
        eligible=[a for a in maps if a['source']=='us' and max(a['updateTime'],a['indexTime'])<cutoff]
        if not eligible or eligible[-1]['status']=='DELETE':
            continue
        a=eligible[-1]
        stamp=a['updateTime']
        main=[v for v in changes[code] if max(v[0],v[-1])<cutoff]
        if not main:continue
        m=main[-1]
        key=str(stamp)+'-'+str(m[0])
        if key in grids:continue
        file=a['contents']['download/grid.xml']
        assert file['lastModified']<cutoff and a['code']==code
        path=fetchgrid(a)
        root=ET.parse(path).getroot()
        assert root.attrib['event_id']==code and ms(root.attrib['process_timestamp'])<cutoff
        assert str(stamp) in file['url']
        grids[key]=dict(updated=stamp,indexed=a['indexTime'],origin=m[0],url=file['url'],center=m[3:5],
                        pgv=sample(root,*m[3:5]))
    print(code,len(changes),len(targets),len(grids),file=sys.stderr)
    return dict(**out,start=start,query=url,changes=changes,targets=targets,grids=list(grids.values()))

print(json.dumps([prepare(i,s) for i,s in enumerate(sets)],ensure_ascii=False,separators=(',',':')))
