"""Deterministic loopback-only HTTP/3 origin for the packaged SADE test."""

import asyncio
import hashlib
import json
import re
import sys
import time

from aioquic.asyncio import QuicConnectionProtocol, serve
from aioquic.h3.connection import H3_ALPN, H3Connection
from aioquic.h3.events import HeadersReceived
from aioquic.quic.configuration import QuicConfiguration
from aioquic.quic.events import ConnectionTerminated, ProtocolNegotiated, StopSendingReceived, StreamReset

SIZE = 32 * 1024 * 1024
CHUNK = 64 * 1024
ETAG = b'"sade-http3-fixture-32MiB"'
PATTERN = bytes(range(251))
DATA = (PATTERN * (SIZE // len(PATTERN) + 1))[:SIZE]


def log(**record):
    print(json.dumps(record), flush=True)


class FixtureProtocol(QuicConnectionProtocol):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.http = None
        self.alpn = None
        self.jobs = {}

    def quic_event_received(self, event):
        if isinstance(event, ProtocolNegotiated):
            self.alpn = event.alpn_protocol
            self.http = H3Connection(self._quic)
        if isinstance(event, (StopSendingReceived, StreamReset)):
            task = self.jobs.get(event.stream_id)
            if task is not None:
                task.cancel()
        if isinstance(event, ConnectionTerminated):
            for task in self.jobs.values():
                task.cancel()
        if self.http is not None:
            for item in self.http.handle_event(event):
                if isinstance(item, HeadersReceived) and item.stream_ended:
                    headers = dict(item.headers)
                    self.jobs[item.stream_id] = asyncio.create_task(self.respond(item.stream_id, headers))

    async def respond(self, stream, headers):
        start = time.monotonic()
        sent = 0
        path = headers.get(b":path", b"")
        method = headers.get(b":method", b"")
        value = headers.get(b"range", b"")
        validator = headers.get(b"if-range", b"")
        status = 200
        try:
            if path == b"/portal" and method == b"GET":
                page = b'<title>HTTP/3 fixture</title><a id="download-h3" href="/sade-h3.bin" download>Download fixture</a>'
                self.http.send_headers(stream, [(b":status", b"200"), (b"content-type", b"text/html; charset=utf-8")])
                self.http.send_data(stream, page, end_stream=True)
                self.transmit()
                return
            if path != b"/sade-h3.bin" or method != b"GET":
                self.http.send_headers(stream, [(b":status", b"404")], end_stream=True)
                self.transmit()
                return
            first, last = 0, SIZE - 1
            match = re.fullmatch(rb"bytes=([0-9]+)-([0-9]*)", value)
            if value and validator == ETAG:
                first = int(match[1]) if match else SIZE
                last = min(int(match[2]), SIZE - 1) if match and match[2] else SIZE - 1
                if first > last:
                    status = 416
                    self.http.send_headers(stream, [(b":status", b"416"), (b"content-range", f"bytes */{SIZE}".encode())],
                                           end_stream=True)
                    self.transmit()
                    return
                status = 206
            outbound = [(b":status", str(status).encode()), (b"content-type", b"application/octet-stream"),
                        (b"content-disposition", b'attachment; filename="sade-h3.bin"'),
                        (b"content-length", str(last - first + 1).encode()), (b"accept-ranges", b"bytes"), (b"etag", ETAG)]
            if status == 206:
                outbound.append((b"content-range", f"bytes {first}-{last}/{SIZE}".encode()))
            self.http.send_headers(stream, outbound)
            self.transmit()
            log(event="request", alpn=self.alpn, stream=stream, range=value.decode(), ifRange=validator.decode(),
                status=status, first=first, last=last, at=start)
            position = first
            while position <= last:
                end = min(position + CHUNK, last + 1)
                self.http.send_data(stream, DATA[position:end], end_stream=end == last + 1)
                self.transmit()
                sent += end - position
                position = end
                await asyncio.sleep(0.03)
        except asyncio.CancelledError:
            pass
        finally:
            self.jobs.pop(stream, None)
            if path == b"/sade-h3.bin":
                log(event="closed", alpn=self.alpn, stream=stream, sent=sent, range=value.decode(),
                    status=status, started=start, ended=time.monotonic())


async def main():
    config = QuicConfiguration(is_client=False, alpn_protocols=H3_ALPN)
    config.load_cert_chain(sys.argv[1], sys.argv[2])
    server = await serve("127.0.0.1", 0, configuration=config, create_protocol=FixtureProtocol)
    try:
        address, port = server._transport.get_extra_info("sockname")
        log(event="ready", port=port, address=address, sha256=hashlib.sha256(DATA).hexdigest(), bytes=SIZE, etag=ETAG.decode())
        await asyncio.Future()
    finally:
        server.close()


if __name__ == "__main__":
    asyncio.run(main())
