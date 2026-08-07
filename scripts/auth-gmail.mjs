#!/usr/bin/env node
/**
 * One-time: mint a Gmail refresh token.
 *
 *   GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... npm run auth:gmail
 *
 * Opens a browser, asks for consent to send mail as you, and prints the refresh
 * token to paste into `wrangler secret put GOOGLE_REFRESH_TOKEN`.
 */

import { createServer } from 'node:http';
import { execFile } from 'node:child_process';

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const PORT = 8765;
const REDIRECT = `http://localhost:${PORT}/callback`;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.');
  process.exit(1);
}

const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' +
  new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/gmail.send',
    access_type: 'offline',
    prompt: 'consent',
  });

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname !== '/callback') {
    res.writeHead(404).end();
    return;
  }

  const code = url.searchParams.get('code');
  if (!code) {
    res.writeHead(400).end('No code returned.');
    server.close();
    return;
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      redirect_uri: REDIRECT,
      grant_type: 'authorization_code',
    }),
  });

  const json = await tokenRes.json();
  if (!json.refresh_token) {
    res.writeHead(500).end('No refresh token. Revoke access and try again.');
    console.error(json);
    server.close();
    return;
  }

  res.end('Done. Back to the terminal.');
  console.log('\nRefresh token:\n');
  console.log(json.refresh_token);
  console.log('\nNow run:  npx wrangler secret put GOOGLE_REFRESH_TOKEN\n');
  server.close();
});

server.listen(PORT, () => {
  console.log('Opening browser for consent...');
  // execFile, not exec: no shell, so the URL cannot be read as shell syntax.
  execFile('open', [authUrl]);
});
