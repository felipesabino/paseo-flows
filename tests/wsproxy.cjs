// Test-only (approved by Felipe 2026-12-14): 127.0.0.1:8798 -> daemon 127.0.0.1:6767, Origin rewritten to the allowed app origin. Stop after each test run.
const net = require('net');
net.createServer(c => {
  c.once('data', buf => {
    const s = net.connect(6767, '127.0.0.1', () => {
      s.write(Buffer.from(buf.toString('latin1').replace(/^Origin: .*$/mi, 'Origin: https://app.paseo.sh').replace(/^Host: .*$/mi, 'Host: 127.0.0.1:6767'), 'latin1'));
      c.pipe(s); s.pipe(c);
    });
    s.on('error', () => c.destroy()); c.on('error', () => s.destroy());
  });
}).listen(8798, '127.0.0.1');
