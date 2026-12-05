import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

const secure = Boolean(process.env.TLS_CERT_FILE);
const port = Number(process.env.PORT || 3001);
const request = (secure ? httpsRequest : httpRequest)({
  host: '127.0.0.1',
  port,
  path: '/api/health',
  timeout: 3000,
  // Loopback probe only: the certificate names the public host, not 127.0.0.1.
  rejectUnauthorized: false,
}, response => {
  let body = '';
  response.setEncoding('utf8');
  response.on('data', chunk => { body += chunk; });
  response.on('end', () => {
    try {
      const health = JSON.parse(body);
      const healthy = response.statusCode === 200 && health.ok === true
        && health.service === 'shiguang-todo' && health.apiVersion === 1;
      process.exit(healthy ? 0 : 1);
    } catch {
      process.exit(1);
    }
  });
});
request.on('timeout', () => request.destroy());
request.on('error', () => process.exit(1));
request.end();
