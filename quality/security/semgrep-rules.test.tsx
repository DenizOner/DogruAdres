// ruleid: dogruadres-no-math-random-security
const badToken = Math.random().toString(36);

// ok: dogruadres-no-math-random-security
const goodId = crypto.randomUUID();

// ruleid: dogruadres-no-dangerously-set-inner-html
const badHtml = <div dangerouslySetInnerHTML={{ __html: userInput }} />;

// ok: dogruadres-no-dangerously-set-inner-html
const goodJsonLd = <script dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;

// ruleid: dogruadres-no-unvalidated-redirect
res.redirect(userInput);

// ruleid: dogruadres-no-unvalidated-redirect
res.redirect(302, userInput);
