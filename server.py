#!/usr/bin/env python3
import http.server
import socketserver
import os
import sys

PORT = 8000

class CustomHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Prevent caching for a smooth development/testing cycle
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        
        # Enable CORS and COOP/COEP headers if needed for modern Web APIs (like SharedArrayBuffer)
        self.send_header("Access-Control-Allow-Origin", "*")
        
        super().end_headers()

    def translate_path(self, path):
        # Ensure we always serve from the directory containing this script
        root = os.path.dirname(os.path.abspath(__file__))
        path = super().translate_path(path)
        rel_path = os.path.relpath(path, os.getcwd())
        return os.path.join(root, rel_path)

# Register correct MIME types (especially for WASM and ESM modules)
CustomHTTPRequestHandler.extensions_map.update({
    ".js": "application/javascript",
    ".mjs": "application/javascript",
    ".wasm": "application/wasm",
    ".css": "text/css",
    ".html": "text/html",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".json": "application/json",
})

def run():
    # Change working directory to the directory of this file
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    
    # Allow port reuse to avoid 'Address already in use' errors on quick restarts
    socketserver.TCPServer.allow_reuse_address = True
    
    with socketserver.TCPServer(("", PORT), CustomHTTPRequestHandler) as httpd:
        print(f"============================================================")
        print(f" Hand Reactive 3D Particle Sphere Server Running Local Host  ")
        print(f"============================================================")
        print(f" URL: http://localhost:{PORT}")
        print(f" Directory: {os.getcwd()}")
        print(f" Stop Server: Ctrl+C")
        print(f"============================================================")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server gracefully...")
            sys.exit(0)

if __name__ == "__main__":
    run()
