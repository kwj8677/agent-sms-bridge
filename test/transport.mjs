import { Duplex } from 'node:stream';
import { request } from 'node:http';

// Exercise Node's HTTP parser, headers and response writer even without bind permission.
export function memoryFetch(server) {
  return (url, options = {}) => new Promise((resolve, reject) => {
    const req = request(url, {
      method: options.method,
      headers: options.headers,
      createConnection() {
        const [client, peer] = pair();
        server.emit('connection', peer);
        return client;
      },
    }, async response => {
      try {
        const parts = [];
        for await (const chunk of response) parts.push(chunk);
        resolve(new Response(Buffer.concat(parts), { status: response.statusCode, headers: response.headers }));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

function pair() {
  function side(other) {
    return new Duplex({
      read() {},
      write(chunk, encoding, done) {
        other().push(Buffer.from(chunk));
        done();
      },
      final(done) {
        other().push(null);
        done();
      },
    });
  }
  const client = side(() => peer);
  const peer = side(() => client);
  return [client, peer];
}
