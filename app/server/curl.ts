// PC transport: curl. FR24's bot protection rejects Node's own HTTP client (fetch and https both get 403 on the
// detail, search and schedule endpoints) but accepts curl. Verified 2026-12-18.
import { execFile } from 'node:child_process';
import { UA, type Transport } from '../core/fr24';

const STATUS_MARK = '\n__HTTP_STATUS__';

export const curlTransport: Transport = (url, timeoutMs, binary) =>
  new Promise((resolve, reject) => {
    execFile(
      'curl',
      ['-s', '--compressed', '-L', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-A', UA,
        '-H', binary ? 'Accept: image/*' : 'Accept: application/json', '-H', 'Referer: https://www.flightradar24.com/',
        '-w', STATUS_MARK + '%{http_code}', url],
      { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err && !stdout?.length) return reject(new Error(`network error: ${err.message.split('\n')[0]}`));
        const idx = stdout.lastIndexOf(STATUS_MARK);
        if (idx < 0) return reject(new Error('network error: no response'));
        resolve({ status: Number(stdout.subarray(idx + STATUS_MARK.length).toString()), body: new Uint8Array(stdout.subarray(0, idx)) });
      },
    );
  });
