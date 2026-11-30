/* global __ENV, __VU */
/**
 * k6 Load Test for TapPay Rust Gateway
 *
 * Usage:
 *   BASE_URL=http://localhost:8080 WS_URL=ws://localhost:8080/ws k6 run backend/k6/load_test.js
 */
import http from 'k6/http';
import ws from 'k6/ws';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const WS_URL = __ENV.WS_URL || 'ws://localhost:8080/ws';

export const options = {
  scenarios: {
    http_edge_reads: {
      executor: 'ramping-vus',
      exec: 'httpEdgeFlow',
      startVUs: 10,
      stages: [
        { duration: '15s', target: 100 },
        { duration: '30s', target: 500 },
        { duration: '15s', target: 0 },
      ],
    },
    ws_receivers: {
      executor: 'constant-vus',
      exec: 'wsReceiverFlow',
      vus: 100,
      duration: '45s',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<50'],
    http_req_failed: ['rate<0.01'],
  },
};

export function httpEdgeFlow() {
  const health = http.get(`${BASE_URL}/health`);
  check(health, { 'health 200': r => r.status === 200 });

  const metrics = http.get(`${BASE_URL}/metrics`);
  check(metrics, { 'metrics 200': r => r.status === 200 });

  sleep(0.1);
}

export function wsReceiverFlow() {
  const receiverAddr = `0x${String(__VU).padStart(40, '0')}`;
  const res = ws.connect(WS_URL, {}, socket => {
    socket.on('open', () => {
      socket.send(
        JSON.stringify({
          type: 'subscribe',
          chainId: 143,
          address: receiverAddr,
        }),
      );
      socket.setInterval(() => {
        socket.send(JSON.stringify({ type: 'ping' }));
      }, 5000);
    });
    socket.setTimeout(() => {
      socket.close();
    }, 10000);
  });
  check(res, { 'ws upgraded 101': r => r && r.status === 101 });
}
