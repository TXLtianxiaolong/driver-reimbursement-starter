import functools
import http.server

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

http.server.ThreadingHTTPServer(
    ("127.0.0.1", 8124),
    functools.partial(Handler, directory=r"D:\Documents\ChatGPT\司机报销\prototype"),
).serve_forever()