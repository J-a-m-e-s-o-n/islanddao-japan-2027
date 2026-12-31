/**
 * A real redis-server with Upstash's REST format in front, so the production
 * storage path (Lua scripts included) is tested without an Upstash account.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { connect } from 'node:net';

export const haveRedis = spawnSync('redis-server', ['--version']).status === 0;

type Reply = string | number | null | Reply[] | Error;

function parse(buf: Buffer, at = 0): [Reply, number] | null {
  const end = buf.indexOf('\r\n', at);
  if (end < 0) return null;
  const line = buf.toString('utf8', at + 1, end);
  const next = end + 2;
  switch (String.fromCharCode(buf[at])) {
    case '+': return [line, next];
    case '-': return [new Error(line), next];
    case ':': return [Number(line), next];
    case '$': {
      const n = Number(line);
      if (n < 0) return [null, next];
      if (buf.length < next + n + 2) return null;
      return [buf.toString('utf8', next, next + n), next + n + 2];
    }
    default: {
      const n = Number(line);
      if (n < 0) return [null, next];
      const out: Reply[] = [];
      let p = next;
      for (let i = 0; i < n; i++) {
        const r = parse(buf, p);
        if (!r) return null;
        out.push(r[0]);
        p = r[1];
      }
      return [out, p];
    }
  }
}

const command = (port: number, args: unknown[]): Promise<Reply> =>
  new Promise((done, fail) => {
    const s = connect(port, '127.0.0.1');
    let buf = Buffer.alloc(0);
    s.on('error', fail);
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const r = parse(buf);
      if (r) (s.end(), done(r[0]));
    });
    const parts = args.map((a) => Buffer.from(String(a)));
    s.write(Buffer.concat([
      Buffer.from(`*${parts.length}\r\n`),
      ...parts.flatMap((p) => [Buffer.from(`$${p.length}\r\n`), p, Buffer.from('\r\n')]),
    ]));
  });

export async function startRedis(token = 'test-token') {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child: ChildProcess = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], { stdio: 'ignore' });
  for (let i = 0; ; i++) {
    try {
      if ((await command(port, ['PING'])) === 'PONG') break;
    } catch (e) {
      if (i > 50) throw e;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  const server: Server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      const reply = (status: number, x: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(x));
      };
      if (req.headers.authorization !== `Bearer ${token}`) return reply(401, { error: 'Unauthorized' });
      const r = await command(port, JSON.parse(body));
      if (r instanceof Error) return reply(400, { error: r.message });
      reply(200, { result: r });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    token,
    stop: () => (server.closeAllConnections(), server.close(), child.kill()),
  };
}
