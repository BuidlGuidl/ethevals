"""A stand-in execution client. It answers SYNCING to every payload, so Lighthouse follows the chain without a synced reth."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SYNCING = {"status": "SYNCING", "latestValidHash": None, "validationError": None}


def answer(method, params):
    if method == "engine_exchangeCapabilities":
        return [m for m in params[0] if m.startswith(("engine_newPayload", "engine_forkchoiceUpdated"))]
    if method.startswith("engine_newPayload"):
        return SYNCING
    if method.startswith("engine_forkchoiceUpdated"):
        return {"payloadStatus": SYNCING, "payloadId": None}
    if method == "engine_getClientVersionV1":
        return [{"code": "XX", "name": "stub", "version": "0", "commit": "0x00000000"}]
    if method == "eth_chainId":
        return "0x1"
    if method == "eth_syncing":
        return False
    return None


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        calls = request if isinstance(request, list) else [request]
        replies = [{"jsonrpc": "2.0", "id": c["id"], "result": answer(c["method"], c.get("params") or [])} for c in calls]
        body = json.dumps(replies if isinstance(request, list) else replies[0]).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("0.0.0.0", 8551), Handler).serve_forever()
