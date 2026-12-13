"""Synchronous client for the loopback-only compute service. No proxy or redirects."""
import hashlib
from http.client import HTTPConnection, HTTPException
import json
import math
import time
from urllib.parse import urlsplit
from uuid import UUID

from . import FluxBenchError


def _service(url, timeout):
    loc = urlsplit(url)
    if (loc.scheme != 'http' or loc.hostname not in ('127.0.0.1', 'localhost') or
            loc.username is not None or loc.query or loc.fragment or loc.path not in ('', '/')):
        raise ValueError('Use the HTTP loopback address printed by Fluxbench Local.')
    if not math.isfinite(timeout) or timeout <= 0:
        raise ValueError('Use a positive timeout in seconds.')
    deadline = time.monotonic() + timeout

    def send(method, endpoint, payload=None, *, raw=False):
        left = deadline - time.monotonic()
        if left <= 0 and method != 'DELETE':
            raise TimeoutError('Local job timed out.')
        conn = HTTPConnection(loc.hostname, loc.port or 80,
                              timeout=3 if method == 'DELETE' else min(left, 30))
        try:
            conn.request(method, '/api/v1/' + endpoint, payload,
                         headers={'Content-Type': 'application/json'})
            response = conn.getresponse()
            body = response.read(9 * 1024 * 1024)
            if not 200 <= response.status < 300:
                raise FluxBenchError(json.loads(body).get('error', 'Local request failed.'))
            return body if raw else json.loads(body)
        except (HTTPException, OSError, ValueError) as error:
            raise FluxBenchError('Check that Fluxbench Local is running.') from error
        finally:
            conn.close()
    return send


def capabilities(*, url='http://127.0.0.1:4174', timeout=10):
    """Return local engines and their availability."""
    return _service(url, timeout)('GET', 'capabilities')


def run_job(engine, input, *, url='http://127.0.0.1:4174', timeout=1500, on_progress=None):
    """Submit JSON settings and retrieve a hash-checked result. Interrupt to cancel."""
    request = _service(url, timeout)
    payload = json.dumps(dict(engine=engine, input=input), allow_nan=False).encode()
    state = request('POST', 'jobs', payload)
    endpoint = 'jobs/' + str(UUID(state['id']))
    delay = 0.08
    try:
        while True:
            if on_progress:
                on_progress(state.copy())
            if state['status'] == 'succeeded':
                data = request('GET', endpoint + '/result', raw=True)
                artifact = state['artifact']
                if len(data) != artifact['bytes'] or hashlib.sha256(data).hexdigest() != artifact['sha256']:
                    raise FluxBenchError('Local result failed its integrity check.')
                return json.loads(data)
            if state['status'] not in ('running', 'queued'):
                raise FluxBenchError(state.get('error', 'Local job stopped.'))
            time.sleep(delay)
            delay = min(delay * 1.5, 0.8)
            state = request('GET', endpoint)
    finally:
        if state['status'] in ('running', 'queued'):
            try:
                request('DELETE', endpoint)
            except FluxBenchError:
                pass
