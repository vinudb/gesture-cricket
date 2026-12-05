#!/usr/bin/env python3
"""Gesture Cricket laptop server (Python standard library only).

- http://localhost:8650      the game, for the laptop on the TV
- https://<laptop-ip>:8443   the same files for the phone (phones only allow the camera on https)
- /ws                        relays body-joint data from the phone to the laptop, same Wi-Fi only

The https certificate is self-signed and made on first run, so the phone shows a warning
once: tap "Advanced" then "Proceed" (Android) or "Show details" then "visit this website" (iPhone).
Camera video never leaves the phone: only joint positions are sent, and only to this laptop.
"""
import base64, hashlib, json, os, socket, ssl, struct, subprocess, sys, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
HTTP_PORT, HTTPS_PORT = 8650, 8443
GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
rooms = {}            # room code -> set of clients
rooms_lock = threading.Lock()


def lan_ip():
    # Connecting a UDP socket sends nothing; it only asks the OS which interface it would use.
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        return s.getsockname()[0]
    except OSError:
        return '127.0.0.1'
    finally:
        s.close()


def ensure_cert(ip):
    d = os.path.join(ROOT, '.cert')
    os.makedirs(d, exist_ok=True)
    cert, key, stamp = os.path.join(d, 'cert.pem'), os.path.join(d, 'key.pem'), os.path.join(d, 'ip.txt')
    if os.path.exists(cert) and os.path.exists(stamp) and open(stamp).read().strip() == ip:
        return cert, key
    print(f'Making a certificate for {ip}…')
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
                    '-days', '825', '-subj', '/CN=Gesture Cricket',
                    '-addext', f'subjectAltName=IP:{ip},DNS:localhost'],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    open(stamp, 'w').write(ip)
    return cert, key


class Client:
    def __init__(self, sock):
        self.sock, self.lock, self.room, self.role = sock, threading.Lock(), None, None

    def send(self, data: bytes, opcode=1):
        n = len(data)
        head = bytes([0x80 | opcode])
        if n < 126: head += bytes([n])
        elif n < 65536: head += bytes([126]) + struct.pack('>H', n)
        else: head += bytes([127]) + struct.pack('>Q', n)
        with self.lock:
            self.sock.sendall(head + data)


def recv_exact(sock, n):
    buf = b''
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk: raise ConnectionError
        buf += chunk
    return buf


def read_frame(sock):
    b1, b2 = recv_exact(sock, 2)
    opcode, masked, n = b1 & 0x0F, b2 & 0x80, b2 & 0x7F
    if n == 126: n = struct.unpack('>H', recv_exact(sock, 2))[0]
    elif n == 127: n = struct.unpack('>Q', recv_exact(sock, 8))[0]
    mask = recv_exact(sock, 4) if masked else None
    data = recv_exact(sock, n)
    if mask: data = bytes(c ^ mask[i % 4] for i, c in enumerate(data))
    return opcode, data


class Handler(SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'   # browsers need 1.1 for the websocket upgrade

    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_GET(self):
        if self.path.startswith('/.cert'):
            self.send_error(404); return
        if self.path == '/info':
            body = json.dumps({'ip': self.server.lan_ip, 'https': HTTPS_PORT, 'http': HTTP_PORT}).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers(); self.wfile.write(body); return
        if self.path.startswith('/ws') and self.headers.get('Upgrade', '').lower() == 'websocket':
            return self.websocket()
        super().do_GET()

    def websocket(self):
        key = self.headers['Sec-WebSocket-Key']
        accept = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
        self.send_response(101)
        self.send_header('Upgrade', 'websocket')
        self.send_header('Connection', 'Upgrade')
        self.send_header('Sec-WebSocket-Accept', accept)
        super().end_headers()
        sock = self.connection
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)   # no batching: every frame goes at once
        me = Client(sock)
        try:
            while True:
                op, data = read_frame(sock)
                if op == 8: break
                if op == 9: me.send(data, 10); continue
                if op != 1: continue
                if me.room is None:
                    try: msg = json.loads(data)
                    except ValueError: continue
                    if msg.get('type') == 'join':
                        me.room, me.role = str(msg.get('room', ''))[:12].upper(), msg.get('role')
                        with rooms_lock: peers = rooms.setdefault(me.room, set()); peers.add(me)
                        note = json.dumps({'type': 'peer', 'role': me.role, 'here': True}).encode()
                        for p in list(peers):
                            if p is not me:
                                try: p.send(note); me.send(json.dumps({'type': 'peer', 'role': p.role, 'here': True}).encode())
                                except OSError: pass
                    continue
                with rooms_lock: peers = list(rooms.get(me.room, ()))
                for p in peers:
                    if p is not me:
                        try: p.send(data)
                        except OSError: pass
        except (ConnectionError, OSError, ValueError):
            pass
        finally:
            if me.room is not None:
                with rooms_lock:
                    peers = rooms.get(me.room, set()); peers.discard(me)
                    left = list(peers)
                    if not peers: rooms.pop(me.room, None)
                for p in left:
                    try: p.send(json.dumps({'type': 'peer', 'role': me.role, 'here': False}).encode())
                    except OSError: pass
            self.close_connection = True


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    ip = lan_ip()
    http = Server(('', HTTP_PORT), Handler); http.lan_ip = ip
    https = None
    try:
        cert, key = ensure_cert(ip)
        https = Server(('', HTTPS_PORT), Handler); https.lan_ip = ip
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(cert, key)
        https.socket = ctx.wrap_socket(https.socket, server_side=True)
        threading.Thread(target=https.serve_forever, daemon=True).start()
    except Exception as e:  # noqa: BLE001
        print('HTTPS for the phone is not available:', e)
    print('\n  Gesture Cricket is running.\n')
    print(f'  Laptop (TV):  http://localhost:{HTTP_PORT}')
    if https: print(f'  Phone:        https://{ip}:{HTTPS_PORT}/sensor.html   (or scan the QR code in the game)')
    print('\n  Keep this window open while you play. Ctrl+C to stop.\n')
    try:
        http.serve_forever()
    except KeyboardInterrupt:
        print('\nStopped.')


if __name__ == '__main__':
    main()
