"""Anonymous RYM connectivity probes. Never changes proxy/DNS/hosts/certificates.

Explicit-proxy bypass does not rule out transparent interception or upstream VPNs.
No browser cookies, credentials, page bodies or full response headers are recorded.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import socket
import ssl
import subprocess
import time
from urllib.parse import urlencode, urlparse

HOST = 'rateyourmusic.com'
LIST = '/list/MarilynRoxie/sonemic-selects-christmas-music/'
MARKER = '\n__RYM_METRICS__'


def fetch(url, proxy=None, resolve=None, accept=None):
    args = ['curl.exe', '--silent', '--show-error', '--include', '--compressed',
            '--connect-timeout', '5', '--max-time', '12', '--max-filesize', '262144',
            '--write-out', MARKER + '%{json}']
    args += ['--proxy', proxy, '--noproxy', ''] if proxy else ['--noproxy', '*']
    if resolve:
        args += ['--resolve', resolve]
    if accept:
        args += ['--header', 'Accept: ' + accept]
    args += [url]
    started = time.monotonic()
    try:
        result = subprocess.run(args, capture_output=True, timeout=16)
        payload, _, raw_metrics = result.stdout.decode('utf-8', 'replace').rpartition(MARKER)
        metrics = json.loads(raw_metrics) if raw_metrics else {}
        # A proxied request can contain a CONNECT response followed by the origin response.
        blocks = re.split(r'\r?\n\r?\n', payload)
        header_blocks = [block for block in blocks if re.match(r'^HTTP/[\d.]+ \d+', block)]
        headers = {}
        if header_blocks:
            for line in header_blocks[-1].splitlines()[1:]:
                if ':' in line:
                    key, value = line.split(':', 1)
                    headers[key.strip().lower()] = value.strip()
        title = re.search(r'<title[^>]*>(.*?)</title>', payload, re.I | re.S)
        details = {'curl_exit': result.returncode, 'http': metrics.get('http_code', 0),
                   'peer': metrics.get('remote_ip'), 'tcp_s': metrics.get('time_connect'),
                   'tls_s': metrics.get('time_appconnect'), 'total_s': metrics.get('time_total'),
                   'certificate_result': metrics.get('ssl_verify_result'),
                   'server': headers.get('server'), 'cf_mitigated': headers.get('cf-mitigated'),
                   'title': re.sub(r'\s+', ' ', title.group(1)).strip()[:160] if title else None,
                   'challenge': headers.get('cf-mitigated') == 'challenge',
                   'error': result.stderr.decode('utf-8', 'replace').strip()[:220] or None}
        # DNS responses are public records, not user data. Keep only DNS answer fields.
        body = next((block for block in reversed(blocks) if block.lstrip().startswith('{')), '')
        return details, body
    except Exception as error:
        return {'error': str(error)[:220], 'total_s': round(time.monotonic() - started, 3)}, ''


def dns_probe(provider, base, qtype='A', proxy=None):
    query = urlencode({'name': HOST, 'type': qtype})
    result, body = fetch(base + '?' + query, proxy=proxy, accept='application/dns-json')
    output = {'provider': provider, 'query': qtype, 'transport': 'explicit_proxy' if proxy else 'proxy_bypassed',
              'http': result.get('http'), 'error': result.get('error')}
    try:
        data = json.loads(body)
        output['dns_status'] = data.get('Status')
        output['answers'] = [{'type': item.get('type'), 'data': item.get('data')}
                             for item in data.get('Answer', []) if item.get('type') in [1, 28, 5]]
        if qtype == 'HTTPS':
            output['https_record_present'] = any(item.get('type') == 65 for item in data.get('Answer', []))
            output['ech_advertised'] = any('ech=' in item.get('data', '').lower() for item in data.get('Answer', []))
    except Exception:
        output['dns_parse_error'] = True
    return output


def hostname_matches(cert, host):
    # Chain verification remains enabled. For the no-SNI probe, verify the original
    # RYM hostname explicitly after TLS, and never request HTTP on a name mismatch.
    for kind, name in cert.get('subjectAltName', []):
        name = name.lower()
        if kind == 'DNS' and (name == host or (name.startswith('*.')
           and host.endswith(name[1:]) and host.count('.') == name.count('.'))):
            return True
    return False


def tls_probe(ip, send_sni=True):
    result = {'ip': ip, 'sni': HOST if send_sni else None}
    started = time.monotonic()
    try:
        context = ssl.create_default_context()
        context.check_hostname = send_sni
        with socket.create_connection((ip, 443), timeout=5) as connection:
            with context.wrap_socket(connection, server_hostname=HOST if send_sni else None) as stream:
                result.update({'tls': stream.version(), 'chain_verified': True,
                               'rym_hostname_verified': hostname_matches(stream.getpeercert(), HOST)})
    except Exception as error:
        result['error'] = type(error).__name__ + ': ' + str(error)[:180]
    result['total_s'] = round(time.monotonic() - started, 3)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--proxy', help='Existing local HTTP proxy, e.g. http://127.0.0.1:7897')
    parser.add_argument('--output', default='dist/rym-network-diagnostic.json')
    args = parser.parse_args()
    if args.proxy:
        proxy = urlparse(args.proxy)
        if proxy.scheme != 'http' or proxy.hostname not in ['127.0.0.1', 'localhost'] or proxy.username or proxy.password:
            parser.error('Only an existing credential-free loopback HTTP proxy is accepted')
    report = {'at_utc': datetime.now(timezone.utc).isoformat(), 'target': HOST,
              'scope': 'Anonymous probes; explicit proxy bypass only; no system changes or user cookies',
              'system_dns': [], 'dns': [], 'http': [], 'tls': []}
    try:
        report['system_dns'] = sorted(set(item[4][0] for item in socket.getaddrinfo(HOST, 443, type=socket.SOCK_STREAM)))
    except Exception as error:
        report['system_dns_error'] = str(error)
    providers = [('Cloudflare', 'https://cloudflare-dns.com/dns-query'),
                 ('Google', 'https://dns.google/resolve'), ('AliDNS', 'https://dns.alidns.com/resolve')]
    with ThreadPoolExecutor(max_workers=3) as pool:
        report['dns'] = list(pool.map(lambda entry: dns_probe(*entry), providers))
        failed = [entry for entry in report['dns'] if entry.get('dns_parse_error')]
        if args.proxy:
            report['dns'] += list(pool.map(lambda entry: dns_probe(*entry, proxy=args.proxy),
                                          [provider for provider in providers if provider[0] in [item['provider'] for item in failed]]))
        report['dns'].append(dns_probe('Cloudflare', providers[0][1], qtype='HTTPS', proxy=args.proxy))
        ips = sorted(set(report['system_dns'] + [item['data'] for entry in report['dns']
                     for item in entry.get('answers', []) if item['type'] == 1]))
        # Probe at most four DNS-published IPv4 addresses; never scan unrelated addresses.
        ips = [ip for ip in ips if re.fullmatch(r'\d+(?:\.\d+){3}', ip)][:4]
        jobs = [('proxy_bypassed', 'https://' + HOST + path, None, None) for path in ['/', LIST, '/robots.txt']]
        jobs += [('fixed_ip_' + ip, 'https://' + HOST + '/', None, HOST + ':443:' + ip) for ip in ips]
        if args.proxy:
            jobs += [('explicit_proxy', 'https://' + HOST + path, args.proxy, None) for path in ['/', LIST]]
        def http_job(job):
            label, url, proxy, resolve = job
            result, _ = fetch(url, proxy, resolve)
            return {'route': label, 'url': url, **result}
        report['http'] = list(pool.map(http_job, jobs))
        report['tls'] = list(pool.map(lambda job: tls_probe(*job), [(ip, sni) for ip in ips[:2] for sni in [True, False]]))
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
