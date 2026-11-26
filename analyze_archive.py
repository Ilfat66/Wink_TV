"""Read-only MPEG-TS diagnostics for an archive interval marked in the running app."""
import base64, collections, datetime, json, os, re, subprocess, urllib.request
from pathlib import Path
import websocket

DATA = Path(os.environ['LOCALAPPDATA']) / 'WinkTVBrowser'
OUT = DATA / 'archive-analysis'
OUT.mkdir(exist_ok=True)

class CDP:
    def __init__(self):
        pages = json.load(urllib.request.urlopen('http://127.0.0.1:19227/json/list', timeout=5))
        page = next(p for p in pages if p.get('type') == 'page' and '/player' in p.get('url', '') and 'wink_tv_guide' not in p.get('url', ''))
        self.ws = websocket.create_connection(page['webSocketDebuggerUrl'], suppress_origin=True, timeout=40)
        self.id = 0

    def evaluate(self, expression):
        self.id += 1
        self.ws.send(json.dumps({'id': self.id, 'method': 'Runtime.evaluate', 'params': {'expression': expression, 'returnByValue': True, 'awaitPromise': True}}))
        while True:
            result = json.loads(self.ws.recv())
            if result.get('id') == self.id:
                if 'error' in result or result.get('result', {}).get('exceptionDetails'):
                    raise RuntimeError(str(result)[:800])
                return result['result']['result'].get('value')

def pts(b):
    return ((b[0] >> 1 & 7) << 30) | (b[1] << 22) | ((b[2] >> 1) << 15) | (b[3] << 7) | (b[4] >> 1)

def scan(data):
    pids, errors, tables, discontinuities, pes = (collections.Counter() for _ in range(5))
    cc, sections, streams, programs, timestamps = {}, {}, {}, {}, {}
    id3, scte = [], []
    offset = next((i for i in range(min(188, len(data))) if data[i] == 0x47 and (i + 188 >= len(data) or data[i + 188] == 0x47)), None)
    if offset is None:
        return {'error': 'no TS sync', 'size': len(data)}

    def section(pid, s):
        table = s[0]
        tables[f'{pid}:{table:02x}'] += 1
        if table == 0 and pid == 0:
            for k in range(8, len(s) - 4, 4):
                if k + 4 <= len(s) - 4:
                    number = int.from_bytes(s[k:k + 2], 'big')
                    if number:
                        programs[number] = ((s[k + 2] & 31) << 8) | s[k + 3]
        elif table == 2:
            end = 12 + ((s[10] & 15) << 8) + s[11]
            while end + 5 <= len(s) - 4:
                typ = s[end]
                epid = ((s[end + 1] & 31) << 8) | s[end + 2]
                size = ((s[end + 3] & 15) << 8) | s[end + 4]
                streams[epid] = {'type': f'0x{typ:02x}', 'descriptors': s[end + 5:end + 5 + size].hex()}
                end += 5 + size
        elif table == 0xfc:
            scte.append({'pid': pid, 'length': len(s), 'hex': s.hex()[:256]})

    def feed(pid, b, initial):
        if initial:
            if not b:
                return
            pointer = b[0]
            # Complete a preceding section before starting the next one.
            if pid in sections and pointer:
                sections[pid] += b[1:1 + pointer]
                drain(pid)
            sections[pid] = bytearray(b[1 + pointer:])
        elif pid in sections:
            sections[pid] += b
        else:
            return
        drain(pid)

    def drain(pid):
        buf = sections[pid]
        while len(buf) >= 3:
            if buf[0] == 255:
                buf.clear()
                break
            size = 3 + ((buf[1] & 15) << 8) + buf[2]
            if size > 4096 or size < 3:
                buf.clear()
                break
            if len(buf) < size:
                break
            section(pid, bytes(buf[:size]))
            del buf[:size]

    for pos in range(offset, len(data) - 187, 188):
        packet = data[pos:pos + 188]
        if packet[0] != 71:
            errors['sync'] += 1
            continue
        pid = ((packet[1] & 31) << 8) | packet[2]
        pids[pid] += 1
        if packet[1] & 128:
            errors['transport_error'] += 1
        mode, start, disc = (packet[3] >> 4) & 3, 4, False
        if mode & 2:
            size = packet[4]
            start += 1 + size
            if size and packet[5] & 128:
                discontinuities[pid] += 1
                disc = True
        if not mode & 1 or start >= 188:
            continue
        counter = packet[3] & 15
        if pid != 8191 and pid in cc and not disc and counter not in (cc[pid], (cc[pid] + 1) % 16):
            errors[f'continuity:{pid}'] += 1
        cc[pid] = counter
        b, initial = packet[start:], bool(packet[1] & 64)
        if pid == 0 or pid in programs.values() or pid in sections or (initial and len(b) > 1 and b[0] < len(b) - 1 and b[1 + b[0]] == 0xfc):
            feed(pid, b, initial)
        if initial and b.startswith(b'\x00\x00\x01') and len(b) > 9:
            pes[f'{pid}:{b[3]:02x}'] += 1
            if b[7] & 128 and len(b) >= 14:
                stamp = pts(b[9:14]) / 90000
                if pid not in timestamps:
                    timestamps[pid] = [stamp, stamp]
                else:
                    timestamps[pid][1] = stamp
    for match in re.finditer(b'ID3', data):
        header = data[match.start():match.start() + 10]
        if len(header) == 10 and header[3] in (2, 3, 4) and header[4] != 255 and all(x < 128 for x in header[6:10]):
            id3.append({'offset': match.start(), 'version': header[3]})
    return {'size': len(data), 'packets': sum(pids.values()), 'pids': dict(pids), 'programs': programs, 'streams': streams, 'tables': dict(tables), 'errors': dict(errors), 'discontinuities': dict(discontinuities), 'pes': dict(pes), 'pts': timestamps, 'id3': id3, 'scte35': scte}

def main():
    observation = json.loads((DATA / 'ad-interval.json').read_text(encoding='utf-8'))
    start = observation['startObservation']['archive']['position']
    end = observation['endObservation']['archive']['position']
    uri = observation['startObservation']['uri']
    c = CDP()
    manifest = c.evaluate("""(async()=>{const master=await(await fetch(URI)).text();const child=master.split('\n').find(s=>s.startsWith('https://'));return child?await(await fetch(child)).text():master})()""".replace('URI', json.dumps(uri)).replace("split('\n')", "split('\\n')"))
    (OUT / 'manifest.m3u8').write_text(manifest, encoding='utf-8')
    entries, epoch, duration = [], None, 0
    for line in manifest.splitlines():
        if line.startswith('#EXT-X-PROGRAM-DATE-TIME:'):
            epoch = datetime.datetime.fromisoformat(line.split(':', 1)[1].replace('Z', '+00:00')).timestamp()
        elif line.startswith('#EXTINF:'):
            duration = float(line.split(':', 1)[1].split(',')[0])
        elif line and not line.startswith('#') and epoch is not None:
            if epoch + duration >= start - 120 and epoch <= end + 90:
                entries.append((epoch, duration, line))
            epoch += duration
    print(f'Scanning {len(entries)} segments ({sum(e[1] for e in entries):.0f} seconds)', flush=True)
    reports = []
    for i, (epoch, duration, url) in enumerate(entries):
        encoded = c.evaluate("""(async()=>{const r=await fetch(URL);if(!r.ok)throw new Error('HTTP '+r.status);const a=new Uint8Array(await r.arrayBuffer());let s='';for(let i=0;i<a.length;i+=32768)s+=String.fromCharCode(...a.subarray(i,i+32768));return btoa(s)})()""".replace('URL', json.dumps(url)))
        raw = base64.b64decode(encoded)
        report = {'epoch': epoch, 'duration': duration, **scan(raw)}
        if any(abs(epoch - target) < 3 for target in (start - 110, start - 60, start - 30, start, start + 30, start + 60, end - 30, end, end + 30, end + 60)):
            sample = OUT / f'{int(epoch)}.ts'
            sample.write_bytes(raw)
            probe = subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-show_programs', '-of', 'json', str(sample)], capture_output=True, text=True, creationflags=subprocess.CREATE_NO_WINDOW)
            report['ffprobe'] = json.loads(probe.stdout) if probe.returncode == 0 else {'error': probe.stderr[:600]}
        reports.append(report)
        (OUT / 'segments.json').write_text(json.dumps(reports, ensure_ascii=False, indent=2), encoding='utf-8')
        if i % 10 == 0 or i + 1 == len(entries):
            print(f'{i + 1}/{len(entries)}; {sum(r["size"] for r in reports)/1e6:.1f} MB; SCTE35={sum(len(r["scte35"]) for r in reports)}; ID3={sum(len(r["id3"]) for r in reports)}', flush=True)
    c.ws.close()
    summary = {'startObservation': start, 'endObservation': end, 'scanStart': entries[0][0], 'scanEnd': entries[-1][0] + entries[-1][1], 'segments': len(reports), 'bytes': sum(r['size'] for r in reports), 'streamConfigurations': list({json.dumps(r['streams'], sort_keys=True) for r in reports}), 'scte35': sum(len(r['scte35']) for r in reports), 'id3': sum(len(r['id3']) for r in reports), 'manifestTags': sorted({line.split(':')[0] for line in manifest.splitlines() if line.startswith('#')}), 'errors': dict(sum((collections.Counter(r['errors']) for r in reports), collections.Counter()))}
    (OUT / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(summary, ensure_ascii=False), flush=True)

if __name__ == '__main__':
    main()
