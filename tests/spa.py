# Test-only static server for the Paseo web bundle with SPA fallback (127.0.0.1 only).
import http.server, os, sys
ROOT = "/Applications/Paseo.app/Contents/Resources/app-dist"
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def send_head(s):
        p = s.translate_path(s.path)
        if not os.path.exists(p): s.path = "/index.html"
        return super().send_head()
    def log_message(s, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", 8799), H).serve_forever()
