"""Local server for Hand Sign FX. Same as `python -m http.server 8000`, but tells the browser never to keep old copies."""
import http.server, sys, webbrowser

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()

    def send_head(self):                       # ignore "only if changed" requests, always send the current file
        for h in ("If-Modified-Since", "If-None-Match"):
            del self.headers[h]
        return super().send_head()

    def log_message(self, *a):
        pass

port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
try:
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
except OSError:
    sys.exit(f"Port {port} is already in use. Close the other (old) server window first, then try again.")
print(f"Hand Sign FX is running at http://localhost:{port}  (Ctrl+C to stop)")
if "--no-open" not in sys.argv:
    webbrowser.open(f"http://localhost:{port}/?t=fresh")
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
