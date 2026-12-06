# Code-Codex feedback authorization

Run `node server.mjs` on a Node.js 22+ service behind an HTTPS endpoint. Configure
`FEEDBACK_OAUTH_ORIGIN` with the public HTTPS origin, `GITHUB_APP_CLIENT_ID` with
the GitHub App's public client ID, and `GITHUB_APP_CLIENT_SECRET` through the
host's secret settings. The service listens on `PORT` (default 8080).

Register `<FEEDBACK_OAUTH_ORIGIN>/callback` as a callback URL in the **Code-Codex
Feedback** GitHub App. Build Code-Codex with
`CODE_CODEX_FEEDBACK_OAUTH_ORIGIN` set to the same HTTPS origin. If using
a different App for a test build, set `CODE_CODEX_FEEDBACK_GITHUB_CLIENT_ID`
to that App's client ID and verify its access to the feedback repository.

The callback sends the browser to the originating loopback review session.
Code-Codex checks the session state and uses the service to exchange the
authorization code with PKCE. Configure access logs to omit query strings
and request bodies for these endpoints. The service receives authorization
parameters only. The desktop sends the redacted Issue draft directly to
GitHub when the user confirms.
