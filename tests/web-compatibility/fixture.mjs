import http from 'node:http';
import https from 'node:https';
import { once } from 'node:events';

const script = `
(async () => {
  const data = await (await fetch('/api')).json();
  const root = document.querySelector('main');
  if (data.kind === 'rich') {
    const output = document.createElement('output');
    const diagram = new Image();
    diagram.src = '/orbit.svg';
    root.append(diagram, output);
    for (const option of data.choices) {
      const control = document.createElement('input');
      control.type = 'radio';
      control.name = 'orbit';
      control.value = option;
      control.onchange = () => output.value = option;
      const label = document.createElement('label');
      label.append(control, option);
      root.append(label);
    }
    await diagram.decode();
  } else root.textContent = data.fallbackMarkdown;
  root.dataset.result = data.kind;
})();`;

export async function fixture(tls) {
  const handler = (request, response) => {
    const electron = /(?:^|\s)Electron\//.test(request.headers['user-agent'] ?? '');
    const reply = (type, body) => {
      response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      response.end(body);
    };
    switch (request.url) {
      case '/': return reply('text/html', '<!doctype html><main></main><script src="/orbit.js"></script>');
      case '/redirect': return response.writeHead(302, { Location: '/' }).end();
      case '/orbit.js': return reply('text/javascript', script);
      case '/orbit.svg': return reply('image/svg+xml',
        '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="100"><ellipse cx="120" cy="50" rx="110" ry="43" fill="none" stroke="blue"/><circle cx="72" cy="50" r="20" fill="orange"/></svg>');
      case '/headers': return reply('application/json', JSON.stringify({
        ua: request.headers['user-agent'], language: request.headers['accept-language'], hints: request.headers['sec-ch-ua'],
      }));
      case '/api': return reply('application/json', JSON.stringify(electron
        ? { kind: 'fallback', fallbackMarkdown: '**Orbit preview**' }
        : { kind: 'rich', choices: ['Periapsis', 'Midway', 'Apoapsis'] }));
      default: return response.writeHead(404).end();
    }
  };
  const server = tls ? https.createServer(tls, handler) : http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: (tls ? 'https' : 'http') + '://127.0.0.1:' + server.address().port,
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }),
  };
}
