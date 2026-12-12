#!/usr/bin/env python3
"""
Launcher lokal untuk BMS BRONE V2 Debug & Monitoring Console.
Menjalankan server HTTP lokal (localhost) agar Web Serial API di Chrome / Edge
dapat langsung terhubung ke ESP32-S3 SuperMini via USB tanpa install library tambahan.
"""

import http.server
import os
import shutil
import socket
import socketserver
import subprocess
import sys
import threading
import time
import webbrowser

APP_DIR = os.path.dirname(os.path.abspath(__file__))
HOST = "127.0.0.1"
DEFAULT_PORT = 8765


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=APP_DIR, **kwargs)

    def log_message(self, format, *args):
        pass  # Keep console clean


def find_free_port(start_port: int) -> int:
    for port in range(start_port, start_port + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind((HOST, port))
                return port
            except OSError:
                continue
    return 0


def open_preferred_browser(url: str) -> None:
    """Prefer Chrome / Edge app-window mode for Web Serial API support."""
    candidates = [
        shutil.which("msedge"),
        shutil.which("chrome"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for exe in candidates:
        if exe and os.path.isfile(exe):
            try:
                subprocess.Popen([exe, f"--app={url}"])
                return
            except Exception:
                pass
    webbrowser.open(url)


def main() -> None:
    port = find_free_port(DEFAULT_PORT)
    if port == 0:
        print("Gagal menemukan port lokal yang kosong.")
        sys.exit(1)

    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer((HOST, port), QuietHandler)
    url = f"http://{HOST}:{port}/index.html"

    print("============================================================")
    print("  BMS BRONE V2 — Debug & Monitoring Console")
    print(f"  Server aktif di : {url}")
    print("  Tekan Ctrl+C atau tutup jendela ini untuk menghentikan.")
    print("============================================================")

    threading.Timer(0.5, lambda: open_preferred_browser(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nServer BMS Monitor dihentikan.")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
