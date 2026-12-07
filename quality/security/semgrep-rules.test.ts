// ruleid: dogruadres-no-math-random-security
const badToken = Math.random().toString(36);

// ok: dogruadres-no-math-random-security
const goodId = crypto.randomUUID();
