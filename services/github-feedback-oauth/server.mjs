import { createServer } from 'node:http';

const tokenEndpoint = 'https://github.com/login/oauth/access_token';
const repositoryId = '1315816980';
const codePattern = /^[A-Za-z0-9_-]{1,256}$/;
const verifierPattern = /^[A-Za-z0-9_-]{43}$/;

export function createHandler({ publicOrigin, clientId, clientSecret }, exchange = fetch) {
  const origin = new URL(publicOrigin);
  if (origin.protocol !== 'https:' || publicOrigin.replace(/\/$/, '') !== origin.origin
      || !clientId || !clientSecret) {
    throw new Error('GitHub feedback OAuth requires a public HTTPS origin and GitHub App credentials.');
  }
  const redirectUri = new URL('/callback', origin).href;

  return async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    try {
      const url = new URL(request.url, origin);
      if (request.method === 'GET' && url.pathname === '/callback') {
        const state = singleParam(url.searchParams, 'state');
        const match = /^([1-9][0-9]{0,4})\.([A-Za-z0-9_-]{43})$/.exec(state ?? '');
        if (!match || Number(match[1]) > 65535) {
          response.writeHead(400).end('Invalid GitHub authorization state.');
          return;
        }
        const loopback = new URL(`http://127.0.0.1:${match[1]}/feedback-oauth`);
        loopback.searchParams.set('state', state);
        const code = singleParam(url.searchParams, 'code');
        if (!url.searchParams.has('error') && codePattern.test(code ?? '')) {
          loopback.searchParams.set('code', code);
        } else {
          loopback.searchParams.set('error', 'authorization_failed');
        }
        response.writeHead(303, { Location: loopback.href }).end();
        return;
      }

      if (request.method === 'POST' && url.pathname === '/exchange') {
        let body = '';
        for await (const chunk of request) {
          body += chunk.toString('ascii');
          if (body.length > 1024) break;
        }
        const params = new URLSearchParams(body);
        const code = singleParam(params, 'code');
        const verifier = singleParam(params, 'code_verifier');
        if (body.length > 1024 || !codePattern.test(code ?? '') || !verifierPattern.test(verifier ?? '')) {
          response.writeHead(400).end('Invalid GitHub authorization request.');
          return;
        }
        const result = await exchange(tokenEndpoint, {
          method: 'POST',
          redirect: 'error',
          headers: { Accept: 'application/json' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            repository_id: repositoryId,
            code,
            code_verifier: verifier,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        const token = result.ok ? await result.json() : null;
        if (typeof token?.access_token !== 'string' || !token.access_token) {
          response.writeHead(502).end('GitHub authorization could not be completed.');
          return;
        }
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          access_token: token.access_token,
          expires_in: token.expires_in,
        }));
        return;
      }
      response.writeHead(404).end();
    } catch {
      response.writeHead(502).end('GitHub authorization could not be completed.');
    }
  };
}

function singleParam(params, key) {
  const values = params.getAll(key);
  return values.length === 1 ? values[0] : null;
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const handler = createHandler({
    publicOrigin: process.env.FEEDBACK_OAUTH_ORIGIN,
    clientId: process.env.GITHUB_APP_CLIENT_ID,
    clientSecret: process.env.GITHUB_APP_CLIENT_SECRET,
  });
  createServer(handler).listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
}
