"""Rebuild the PGV snapshot from versioned USGS ShakeMap grids.
python3 scripts/trigger-inputs.py > review.json
Optionally supply a folder of cached <event id>.xml grids as the first argument.
"""
import json
import math
import pathlib
import sys
import urllib.request
import xml.etree.ElementTree as ET

PRODUCTS = {
    'usp000e12e': 'atlas/1594173420049',
    'us6000pi9w': 'us/1754862989124',
    'us20002926': 'atlas/1594162031303',
    'usp00095cb': 'atlas/1594169187275',
    # Preferred USGS ShakeMap grids, including the no-target Jajarkot sequence.
    'usp0001959': 'atlas/1594164555905',
    'usp0003k6t': 'atlas/1594165907947',
    'usp000atjx': 'atlas/1600454101912',
    'us7000incn': 'us/1673537577444',
    'us6000lcgj': 'us/1701687759425',
    'us7000l8p5': 'us/1704772934312',
}


def sample(study):
    event_id = study['id']
    version = PRODUCTS[event_id]
    url = f'https://earthquake.usgs.gov/product/shakemap/{event_id}/{version}/download/grid.xml'
    if len(sys.argv) > 1:
        data = (pathlib.Path(sys.argv[1]) / (event_id + '.xml')).read_bytes()
    else:
        with urllib.request.urlopen(url, timeout=90) as response:
            data = response.read()
    root = ET.fromstring(data)
    event = root.find('{*}event').attrib
    assert event['event_id'] == event_id == study['rows'][0][0]
    assert all(abs(float(event[k]) - v) < .001 for k, v in zip(('lon','lat'), study['rows'][0][4:6]))
    lon, lat = study['rows'][0][4:6]
    pgv = sample_grid(root,lon,lat)
    return dict(id=event_id, url=url, updated=int(version.split('/')[1]),
                stations=int(event['seismic_stations']), center=[lon, lat], pgv=pgv)


def sample_grid(root,lon,lat):
    spec = root.find('{*}grid_specification').attrib
    nx, ny = int(spec['nlon']), int(spec['nlat'])
    fields = {f.get('name'): f for f in root.findall('{*}grid_field')}
    assert fields['PGV'].get('units') in ('cm/s', 'cms')
    index = int(fields['PGV'].get('index')) - 1
    rows = root.find('{*}grid_data').text.strip().splitlines()
    assert len(rows) == nx * ny
    west, east = float(spec['lon_min']), float(spec['lon_max'])
    south, north = float(spec['lat_min']), float(spec['lat_max'])
    dx, dy = (east - west) / (nx - 1), (north - south) / (ny - 1)

    def val(i, j):
        row = rows[i + j * nx].split()
        assert abs(float(row[0]) - (west + i * dx)) < .001
        assert abs(float(row[1]) - (north - j * dy)) < .001
        value = float(row[index])
        assert math.isfinite(value) and value >= 0
        return value

    def interpolate(lon, lat):
        if not (west <= lon <= east and south <= lat <= north):
            return None
        x, y = (lon - west) / dx, (north - lat) / dy
        i, j = min(int(x), nx - 2), min(int(y), ny - 2)
        a, b = x - i, y - j
        return round((1-b)*((1-a)*val(i,j) + a*val(i+1,j)) +
                     b*((1-a)*val(i,j+1) + a*val(i+1,j+1)), 5)

    km = 111.2 * math.cos(math.radians(lat))
    pgv = [interpolate(lon+x/km, lat+y/111.2)
           for x in range(-250, 251, 10) for y in range(-250, 251, 10)
           if x*x+y*y <= 250**2]
    return pgv


if __name__ == '__main__':
    studies = json.loads(pathlib.Path('data/ruptures.json').read_text())
    for s in json.loads(pathlib.Path('data/nepal-replays.json').read_text())['sequences']:
        studies.append(dict(id=s['rows'][0][0], rows=s['rows']))
    assert len(studies) == len(PRODUCTS)
    print(json.dumps([sample(g) for g in studies], separators=(',', ':')))
