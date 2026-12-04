"""Loopback-only OTLP test receiver. Not a replacement for the real Collector."""
import json
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest
from opentelemetry.proto.collector.metrics.v1.metrics_service_pb2 import ExportMetricsServiceRequest
from google.protobuf.json_format import MessageToDict

evidence = {"spans": [], "metricNames": [], "services": [], "metricsByService": {}}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        payload = json.dumps(evidence).encode()
        self.send_response(200)
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        if self.headers.get('Transfer-Encoding') == 'chunked':
            chunks = []
            while True:
                size = int(self.rfile.readline().strip().split(b';')[0], 16)
                if size == 0:
                    self.rfile.readline()
                    break
                chunks.append(self.rfile.read(size))
                self.rfile.read(2)
            raw = b''.join(chunks)
        else:
            raw = self.rfile.read(int(self.headers['Content-Length']))
        is_metrics = self.path == '/v1/metrics'
        if 'application/json' in self.headers.get('Content-Type', ''):
            body = json.loads(raw)
        else:
            message = ExportMetricsServiceRequest() if is_metrics else ExportTraceServiceRequest()
            message.ParseFromString(raw)
            body = MessageToDict(message)
        for resource in body.get('resourceMetrics' if is_metrics else 'resourceSpans', []):
            service = next((a['value'].get('stringValue') for a in resource.get('resource', {}).get('attributes', []) if a['key'] == 'service.name'), 'unknown')
            if service not in evidence['services']:
                evidence['services'].append(service)
            for scope in resource.get('scopeMetrics' if is_metrics else 'scopeSpans', []):
                if is_metrics:
                    for metric in scope.get('metrics', []):
                        names = evidence['metricsByService'].setdefault(service, [])
                        if metric['name'] not in names:
                            names.append(metric['name'])
                        if metric['name'] not in evidence['metricNames']:
                            evidence['metricNames'].append(metric['name'])
                else:
                    for span in scope.get('spans', []):
                        evidence['spans'].append({"service": service, "name": span['name'],
                                                  "traceId": span['traceId'], "spanId": span['spanId'],
                                                  "parentSpanId": span.get('parentSpanId')})
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'{}')


HTTPServer(('127.0.0.1', int(sys.argv[1])), Handler).serve_forever()
