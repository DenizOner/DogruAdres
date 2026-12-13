// #761 P-15 / GAP-04: executed SMTP send proof using the REAL DoğruAdres
// SMTP client (sendSmtpEmail) against a loopback capture server.
// Scope, honestly named: (1) the real application SMTP client ran and
// completed the protocol exchange; (2) the loopback capture server accepted
// and captured the message. NOT proven here: delivery to any external
// provider, any real mailbox, or any non-loopback host. NODE_ENV=test
// + 127.0.0.1 is the client's isolated-loopback allowance; no external or
// real user address is involved — synthetic recipient only.
process.env.NODE_ENV = 'test';
process.env.SMTP_ENABLED = 'true';
process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = '2525';
process.env.SMTP_SECURITY = 'none';
process.env.SMTP_FROM_EMAIL = 'foundation-proof@dogruadres.invalid';
import { createServer } from 'node:net';
import { sendSmtpEmail } from '../src/modules/dogruadres-access/notifications/smtp/smtp-client.ts';

const PORT = 2525;
const received = [];
const server = createServer((socket) => {
  socket.write('220 foundation-proof-smtp ready\r\n');
  let buf = '';
  let inData = false;
  socket.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    received.push(chunk.toString('utf8'));
    let idx;
    while ((idx = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      if (inData) {
        if (line === '.') { inData = false; socket.write('250 OK queued\r\n'); }
        continue;
      }
      if (/^EHLO/i.test(line)) socket.write('250-foundation-proof-smtp\r\n250 OK\r\n');
      else if (/^HELO/i.test(line)) socket.write('250 OK\r\n');
      else if (/^MAIL FROM/i.test(line)) socket.write('250 OK\r\n');
      else if (/^RCPT TO/i.test(line)) socket.write('250 OK\r\n');
      else if (/^DATA/i.test(line)) { inData = true; socket.write('354 End data with <CR><LF>.<CR><LF>\r\n'); }
      else if (/^QUIT/i.test(line)) { socket.write('221 Bye\r\n'); socket.end(); }
      else socket.write('250 OK\r\n');
    }
  });
});

await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
console.log(`SMTP_PROOF listening=127.0.0.1:${PORT}`);

const result = await sendSmtpEmail(
  {
    to: 'synthetic-recipient@dogruadres.invalid',
    subject: 'Foundation SMTP send proof',
    text: 'Disposable CI proof message. Not a real delivery.',
  },
  {
    enabled: true,
    host: '127.0.0.1',
    port: PORT,
    security: 'none',
    fromEmail: 'foundation-proof@dogruadres.invalid',
    fromName: 'Foundation Proof',
  }
);
const captured = received.join('');
if (!captured.includes('foundation-proof@dogruadres.invalid') || !captured.includes('synthetic-recipient@dogruadres.invalid')) {
  throw new Error('captured payload missing envelope addresses');
}
console.log(`SENT messageId=${String(result.messageId).slice(0, 40)} accepted=${result.accepted.join(',')}`);
console.log('SMTP_SCOPE loopback-capture-only external-provider-delivery=NOT_TESTED mailbox-delivery=NOT_TESTED');
console.log('SMTP_SEND_PROOF PASS');
server.close();
process.exit(0);
