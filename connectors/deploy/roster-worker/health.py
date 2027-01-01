import json
import socket

with socket.socket(socket.AF_UNIX) as client:
    client.settimeout(6)
    client.connect("/control/worker.sock")
    client.sendall(b'{"op":"status"}\n')
    if "on" not in json.loads(client.makefile("rb").readline(8192))["value"]:
        raise SystemExit(1)
