#!/usr/bin/env python3
"""ZCL: sends a short security summary from Wazuh to the ZCL Command Centre every 5 minutes.
Runs on the Wazuh server as its own user. It only READS four kinds of Wazuh lists, with an account that can do nothing else.
What leaves the server: computer names, whether the agent is connected, how many known weaknesses each computer and program has,
the three worst weaknesses of each program, and the title, level, time and computer of serious alerts. No event contents, user names, files or addresses.
Look without sending:  sudo -u zclsec python3 /opt/zcl/zcl-security.py --look"""
import base64, datetime, json, os, ssl, sys, time, urllib.request

API = 'https://script.google.com/macros/s/AKfycbxeV9fLTBAJ9xSB8KZWYq-DB3zPGjwtvpvU5UoGFDiHfbP0gWQjLvYVNpGlu7RQIM4aow/exec'
CONF = os.environ.get('ZCL_CONF', '/etc/zcl-security.json')
INDEXER = os.environ.get('ZCL_INDEXER', 'https://127.0.0.1:9200')
LEVELS = ['critical', 'high']
CACHE = os.environ.get('ZCL_CACHE', '/var/lib/zcl-security/holes.json')
CVE = os.environ.get('ZCL_CVE', 'https://cveawg.mitre.org/api/cve/')


def ask(conf, index, body):
    # The indexer is on this same machine, so its own certificate isn't checked
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
    r = urllib.request.Request(f'{INDEXER}/{index}/_search?ignore_unavailable=true&allow_no_indices=true', json.dumps(body).encode(), {'Content-Type': 'application/json',
        'Authorization': 'Basic ' + base64.b64encode(f"{conf['user']}:{conf['password']}".encode()).decode()})
    with urllib.request.urlopen(r, timeout=60, context=ctx if INDEXER.startswith('https') else None) as f:
        return json.load(f).get('aggregations', {})


def ms(t):
    if isinstance(t, (int, float)): return int(t)
    try: return int(datetime.datetime.fromisoformat(str(t).replace('Z', '+00:00')).timestamp() * 1000)
    except ValueError: return 0


def explain(notes):
    # Wazuh doesn't keep what a hole is, so that comes from the public CVE list, once per hole. Only the hole's number is asked for
    try:
        with open(CACHE) as f: known = json.load(f)
    except (OSError, ValueError): known = {}
    end, bad, new = time.time() + 90, 0, False
    for i in notes:
        if notes[i][1] or known.get(i) or not i.startswith('CVE-') or bad > 2 or time.time() > end: continue
        try:
            with urllib.request.urlopen(urllib.request.Request(CVE + i, headers={'User-Agent': 'zcl-security'}), timeout=10) as f: d = json.load(f)['containers']['cna'].get('descriptions') or []
            known[i] = ' '.join(next((x['value'] for x in d if str(x.get('lang')).startswith('en')), '').split())[:250]; new = True
        except (OSError, ValueError, KeyError) as x: bad += 1; print('No description yet for', i, x, file=sys.stderr)
    for i in notes: notes[i][1] = notes[i][1] or known.get(i, '')
    if new:
        try:
            with open(CACHE + '.new', 'w') as f: json.dump(known, f)
            os.replace(CACHE + '.new', CACHE)
        except OSError as x: print('Descriptions not kept:', x, file=sys.stderr)


def latest(size, fields): return {'top_hits': {'size': 1, 'sort': [size], '_source': fields}}


def buckets(a, k): return a.get(k, {}).get('buckets', [])


def summary(conf):
    pcs = {}
    row = lambda n: pcs.setdefault(n, {'name': n, 'status': 'joined', 'seen': 0, 'c': 0, 'h': 0, 'm': 0, 'l': 0})
    # Which computers have the agent: Wazuh's own status list, and the inventory for any the list doesn't have yet
    a = ask(conf, 'wazuh-metrics-agents*', {'size': 0, 'query': {'range': {'@timestamp': {'gte': 'now-1d'}}}, 'aggs': {'a': {'terms': {'field': 'wazuh.agent.id', 'size': 1000},
        'aggs': {'l': latest({'@timestamp': 'desc'}, ['wazuh.agent.name', 'wazuh.agent.status', 'wazuh.agent.last_seen', 'wazuh.agent.host.os.platform'])}}}})
    for b in buckets(a, 'a'):
        g = b['l']['hits']['hits'][0]['_source'].get('wazuh', {}).get('agent', {})
        if g.get('name'): row(g['name']).update(status=g.get('status') or 'joined', seen=ms(g.get('last_seen')))
    a = ask(conf, 'wazuh-states-inventory-system*', {'size': 0, 'aggs': {'a': {'terms': {'field': 'wazuh.agent.name', 'size': 1000}}}})
    for b in buckets(a, 'a'): row(b['key'])
    # Known weaknesses: per computer, and per program so it's clear what to update
    a = ask(conf, 'wazuh-states-vulnerabilities*', {'size': 0, 'aggs': {'a': {'terms': {'field': 'wazuh.agent.name', 'size': 1000}, 'aggs': {'s': {'terms': {'field': 'vulnerability.severity', 'size': 10}}}},
        'p': {'filter': {'terms': {'vulnerability.severity': ['Critical', 'High', 'critical', 'high']}}, 'aggs': {'n': {'terms': {'field': 'package.name', 'size': 100}, 'aggs': {
            's': {'terms': {'field': 'vulnerability.severity', 'size': 10}, 'aggs': {'u': {'cardinality': {'field': 'vulnerability.id'}}}}, 'w': {'terms': {'field': 'wazuh.agent.name', 'size': 300}}}}}}}})
    for b in buckets(a, 'a'):
        for s in buckets(b, 's'):
            k = str(s['key'])[:1].lower()
            if k in 'chml': row(b['key'])[k] += s['doc_count']
    weak = []
    for b in buckets(a.get('p', {}), 'n'):
        n = {'c': 0, 'h': 0}
        for s in buckets(b, 's'):
            if str(s['key'])[:1].lower() in n: n[str(s['key'])[:1].lower()] += s['u']['value']
        weak.append({'name': b['key'], **n, 'pcs': [w['key'] for w in buckets(b, 'w')]})
    # The same per computer, with the three worst holes and what each one is
    holes, notes = [], {}
    try:
        a = ask(conf, 'wazuh-states-vulnerabilities*', {'size': 0, 'query': {'terms': {'vulnerability.severity': ['Critical', 'High', 'critical', 'high']}}, 'aggs': {'a': {'terms': {'field': 'wazuh.agent.name', 'size': 300}, 'aggs': {'n': {'terms': {'field': 'package.name', 'size': 40}, 'aggs': {
            's': {'terms': {'field': 'vulnerability.severity', 'size': 10}, 'aggs': {'u': {'cardinality': {'field': 'vulnerability.id'}}}},
            't': {'top_hits': {'size': 6, 'sort': [{'vulnerability.score.base': {'order': 'desc', 'unmapped_type': 'double', 'missing': '_last'}}, {'vulnerability.id': {'order': 'desc', 'unmapped_type': 'keyword'}}], '_source': ['vulnerability.id', 'vulnerability.severity', 'vulnerability.description', 'package.version']}}}}}}}})
        for b in buckets(a, 'a'):
            for g in buckets(b, 'n'):
                h = {'pc': b['key'], 'name': g['key'], 'ver': '', 'c': 0, 'h': 0, 'top': []}
                for s in buckets(g, 's'): h[str(s['key'])[:1].lower()] += s['u']['value']
                for x in sorted((x['_source'] for x in g['t']['hits']['hits']), key=lambda x: str(x['vulnerability'].get('severity'))[:1].lower() != 'c'):
                    v = x['vulnerability']; h['ver'] = h['ver'] or str(x.get('package', {}).get('version') or '')
                    if v['id'] not in h['top'] and len(h['top']) < 3: h['top'].append(v['id']); notes[v['id']] = [str(v.get('severity'))[:1].lower(), ' '.join(str(v.get('description') or '').split())[:250]]
                holes.append(h)
        holes.sort(key=lambda h: (-h['c'], -h['h'])); explain(notes)
    except (KeyError, OSError) as x: print('Holes per computer left out:', x, file=sys.stderr); holes = None
    weak.sort(key=lambda w: (-w['c'], -w['h']))
    # Serious alerts of the last 7 days: the same alert on the same computer is one line
    a = ask(conf, 'wazuh-findings-v5-*', {'size': 0, 'query': {'bool': {'filter': [{'range': {'@timestamp': {'gte': 'now-7d'}}}, {'terms': {'wazuh.rule.level': LEVELS}}]}},
        'aggs': {'v': {'terms': {'field': 'wazuh.rule.level', 'size': 5}, 'aggs': {'t': {'terms': {'field': 'wazuh.rule.title', 'size': 100}, 'aggs': {'w': {'terms': {'field': 'wazuh.agent.name', 'size': 100, 'missing': ''},
            'aggs': {'f': {'min': {'field': '@timestamp'}}, 'e': {'max': {'field': '@timestamp'}}}}}}}}}})
    alerts = [{'level': v['key'], 'title': t['key'], 'pc': w['key'], 'n': w['doc_count'], 'first': int(w['f']['value'] or 0), 'last': int(w['e']['value'] or 0)}
              for v in buckets(a, 'v') for t in buckets(v, 't') for w in buckets(t, 'w')
              if 'vulnerability detected' not in t['key'].lower()] # news of a known hole: it's in the lists above, and nobody attacked anything
    alerts.sort(key=lambda x: (LEVELS.index(x['level']), -x['last']))
    return {'pcs': sorted(pcs.values(), key=lambda p: p['name'].lower()), 'alerts': alerts[:300], 'weak': weak, 'holes': None if holes is None else holes[:2000], 'notes': notes}


def send(body):
    r = urllib.request.Request(os.environ.get('ZCL_API', API), json.dumps(body).encode(), {'Content-Type': 'text/plain'})
    with urllib.request.urlopen(r, timeout=60) as f: return json.load(f)


def main():
    if '--key' in sys.argv: # used by the setup: is this key right?
        r = send({'action': 'secPush', 'key': sys.stdin.read().strip(), 'test': True}); sys.exit(0 if r.get('ok') else r.get('error', 'The key was refused.'))
    with open(CONF) as f: conf = json.load(f)
    s = summary(conf); line = f"{len(s['pcs'])} computers, {len(s['alerts'])} serious alerts, {len(s['weak'])} programs with serious weaknesses"
    if '--look' in sys.argv:
        print(line); [print('  ', p) for p in s['pcs'][:40]]; [print('  ', x) for x in s['alerts'][:15]]; [print('  ', w['name'], w['c'], w['h'], len(w['pcs'])) for w in s['weak'][:15]]; [print('  ', h['pc'], h['name'], h['ver'], h['c'], h['h'], *h['top']) for h in (s['holes'] or [])[:8]]; print('  ', *(f'{k} {v[1][:90]}' for k, v in list(s['notes'].items())[:2])); return
    r = send({'action': 'secPush', 'key': conf['key'], **s})
    if not r.get('ok'): sys.exit('Refused: ' + str(r.get('error')))
    print('Sent ' + line + '.')


if __name__ == '__main__': main()
