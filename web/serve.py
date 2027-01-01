#!/usr/bin/env python3
"""HTTP server with no-cache headers for LIDEX website preview."""
import http.server
import socketserver
import os

class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

if __name__ == '__main__':
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(('0.0.0.0', 8080), NoCacheHandler) as httpd:
        print('Serving on http://0.0.0.0:8080 with no-cache headers')
        httpd.serve_forever()
