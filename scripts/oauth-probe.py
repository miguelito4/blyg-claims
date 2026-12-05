#!/usr/bin/env python3
"""Walk the composer's Connect flow against a LOCAL Studio node, step by step,
the way a browser would: register a public client, authorize while signed out,
log in, consent, and exchange the code. Prints every hop, so a step that
doesn't return where it should is visible.

    python3 scripts/oauth-probe.py http://127.0.0.1:8787/ PASSWORD [redirect_uri]

Only for a throwaway local node: it registers a client and logs in. The redirect
URI must be https on a non-loopback host (Studio rejects anything else for web
clients); it is never fetched, so https://blyggi.com/app/ works.
"""
import base64, hashlib, http.cookiejar, json, re, secrets, sys, urllib.parse, urllib.request

origin = sys.argv[1].rstrip('/') + '/'
password = sys.argv[2]
redirect = sys.argv[3] if len(sys.argv) > 3 else 'http://127.0.0.1:8000/app/'
assert urllib.parse.urlsplit(origin).hostname in ('127.0.0.1', 'localhost'), 'local nodes only'

class LocalPolicy(http.cookiejar.DefaultCookiePolicy):
    # Browsers send Secure cookies to http://localhost and 127.0.0.1; Python's jar doesn't.
    def return_ok_secure(self, cookie, request):
        return True

jar = http.cookiejar.CookieJar(policy=LocalPolicy())

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None

opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar), NoRedirect)

def req(method, url, data=None, headers=None):
    body = None
    h = dict(headers or {})
    if isinstance(data, dict) and h.get('Content-Type') == 'application/json':
        body = json.dumps(data).encode()
    elif isinstance(data, dict):
        body = urllib.parse.urlencode(data, doseq=True).encode()
        h.setdefault('Content-Type', 'application/x-www-form-urlencoded')
    r = urllib.request.Request(url, data=body, method=method, headers=h)
    try:
        res = opener.open(r)
    except urllib.error.HTTPError as e:
        res = e
    text = res.read().decode('utf-8', 'replace')
    return res.status, res.headers, text

def hop(label, method, url, **kw):
    status, headers, text = req(method, url, **kw)
    loc = headers.get('Location')
    print(f'{label}: {method} {url[:110]} -> {status}{" -> " + loc[:140] if loc else ""}')
    return status, headers, text, (urllib.parse.urljoin(url, loc) if loc else None)

d = json.loads(req('GET', origin + 'studio/auth/.well-known/openid-configuration')[2])
s, _, t = req('POST', d['registration_endpoint'], {
    'client_name': 'Blyggi probe', 'redirect_uris': [redirect], 'grant_types': ['authorization_code'],
    'response_types': ['code'], 'token_endpoint_auth_method': 'none', 'scope': 'owner:read owner:draft owner:publish',
}, {'Content-Type': 'application/json', 'Origin': urllib.parse.urlsplit(redirect)._replace(path='', query='').geturl()})
print('register:', s, t[:200])
client = json.loads(t)['client_id']

verifier = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b'=').decode()
challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
q = urllib.parse.urlencode({
    'response_type': 'code', 'client_id': client, 'redirect_uri': redirect, 'scope': 'owner:read owner:draft owner:publish',
    'state': 'st123', 'code_challenge': challenge, 'code_challenge_method': 'S256', 'resource': origin + 'api',
})
nav = {'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate'}
_, _, _, nxt = hop('1 authorize (signed out)', 'GET', d['authorization_endpoint'] + '?' + q, headers=nav)
_, _, page, _ = hop('2 login page', 'GET', nxt, headers=nav)
form = dict(re.findall(r'<input type="hidden" name="([^"]+)" value="([^"]*)"', page))
form = {k: v.replace('&amp;', '&').replace('&quot;', '"').replace('&#39;', "'").replace('&lt;', '<').replace('&gt;', '>') for k, v in form.items()}
print('   hidden fields:', {k: v[:120] for k, v in form.items()})
action = urllib.parse.urljoin(nxt, re.search(r'<form method="post" action="([^"]+)"', page).group(1).replace('&amp;', '&'))
same = {'Origin': urllib.parse.urlsplit(origin)._replace(path='').geturl().rstrip('/'), 'Sec-Fetch-Site': 'same-origin'}
_, _, _, nxt = hop('3 log in', 'POST', action, data={**form, 'password': password}, headers=same)
step = 4
while nxt and not nxt.startswith(redirect):
    status, _, page, after = hop(f'{step} follow', 'GET', nxt, headers={'Sec-Fetch-Site': 'same-origin'})
    step += 1
    if after:
        nxt = after
        continue
    if 'name="handle"' in page:
        handle = re.search(r'name="handle" value="([^"]+)"', page).group(1)
        scopes = re.findall(r'name="scope" value="([^"]+)"', page)
        caction = urllib.parse.urljoin(nxt, re.search(r'<form method="post" action="([^"]+)"', page).group(1))
        print('   consent page, scopes', scopes)
        _, _, _, nxt = hop(f'{step} allow', 'POST', caction, data={'handle': handle, 'decision': 'allow', 'scope': scopes}, headers=same)
        step += 1
        continue
    print('   STOPPED: neither a redirect nor a consent page. Body starts:', re.sub(r'\s+', ' ', page)[:300])
    sys.exit(1)

if not nxt:
    print('   STOPPED without returning to the client')
    sys.exit(1)
params = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(nxt).query))
print('returned to client with', {k: (v[:12] + '…' if k == 'code' else v) for k, v in params.items()})
s, _, t = req('POST', d['token_endpoint'], {
    'grant_type': 'authorization_code', 'code': params.get('code', ''), 'redirect_uri': redirect,
    'client_id': client, 'code_verifier': verifier, 'resource': origin + 'api',
}, {'Origin': urllib.parse.urlsplit(redirect)._replace(path='', query='').geturl()})
print('token:', s, re.sub(r'"access_token":"[^"]+"', '"access_token":"…"', t)[:200])
