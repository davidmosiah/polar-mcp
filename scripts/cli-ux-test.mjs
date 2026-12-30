import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { browserOpenCommand, parseLocalRedirectUri } from '../dist/cli/auth.js';
import { buildConnectionStatus } from '../dist/services/connection-status.js';
import { PolarClient } from '../dist/services/polar-client.js';

const defaultScopes = 'activity:read calendar:read continuous_samples:read devices:read nightly_recharge:read ppi_data:read profile:read routes:read skin_contact:read sleep:read sports:read temperature_measurement:read tests:read training_sessions:read training_targets:read user_subscription:read';
const dir = mkdtempSync(join(tmpdir(), 'polar-mcp-cli-'));

try {
  const missing = await buildConnectionStatus({ env: {}, homeDir: dir, nowMs: 1_000_000 });
  assert.equal(missing.ok, false);
  assert.equal(missing.ready_for_polar_api, false);
  assert.deepEqual(missing.missing_env, ['POLAR_CLIENT_ID', 'POLAR_CLIENT_SECRET', 'POLAR_REDIRECT_URI']);
  assert.ok(missing.next_steps.some((step) => step.includes('POLAR_CLIENT_ID')));

  const tokenPath = join(dir, 'tokens.json');
  writeFileSync(tokenPath, JSON.stringify({
    access_token: 'access',
    refresh_token: 'refresh',
    expires_at: 2_000_000,
    scope: defaultScopes
  }), { mode: 0o600 });

  const ready = await buildConnectionStatus({
    env: {
      POLAR_CLIENT_ID: 'client-id',
      POLAR_CLIENT_SECRET: 'client-secret',
      POLAR_REDIRECT_URI: 'http://127.0.0.1:4567/callback',
      POLAR_TOKEN_PATH: tokenPath,
      POLAR_PRIVACY_MODE: 'summary',
      POLAR_CACHE: 'sqlite'
    },
    homeDir: dir,
    nowMs: 1_000_000
  });
  assert.equal(ready.ok, true);
  assert.equal(ready.ready_for_polar_api, true);
  assert.equal(ready.privacy_mode, 'summary');
  assert.equal(ready.cache.enabled, false, 'POLAR_CACHE must not report an active cache: authenticated responses are never cached');
  assert.equal(ready.token.exists, true);
  assert.equal(ready.token.secure_permissions, true);
  assert.equal(ready.token.has_refresh_token, true);
  assert.equal(ready.oauth.scope_status, 'ok');

  assert.deepEqual(parseLocalRedirectUri('http://127.0.0.1:4567/callback'), {
    host: '127.0.0.1',
    port: 4567,
    path: '/callback'
  });
  assert.throws(() => parseLocalRedirectUri('https://example.com/callback'), /local redirect URI/i);

  const authUrl = new PolarClient({
    clientId: 'client-id',
    clientSecret: 'client-secret',
    redirectUri: 'http://127.0.0.1:4567/callback',
    scopes: defaultScopes.split(' '),
    tokenPath,
    privacyMode: 'summary',
    cacheEnabled: false,
    cachePath: join(dir, 'cache.sqlite')
  }).authUrl('state1234');
  assert.ok(authUrl.split('&').length >= 5, 'Polar OAuth URL must include multiple &-separated query parameters');

  const winOpen = browserOpenCommand(authUrl, 'win32');
  assert.notEqual(winOpen.command.toLowerCase(), 'cmd', 'win32 must not invoke cmd.exe, which splits OAuth URLs at &');
  assert.notEqual(winOpen.command.toLowerCase(), 'cmd.exe', 'win32 must not invoke cmd.exe, which splits OAuth URLs at &');
  assert.equal(winOpen.command, 'rundll32');
  assert.deepEqual(winOpen.args, ['url.dll,FileProtocolHandler', authUrl]);
  const winParsed = new URL(winOpen.args[1]);
  assert.equal(winParsed.searchParams.get('client_id'), 'client-id');
  assert.equal(winParsed.searchParams.get('redirect_uri'), 'http://127.0.0.1:4567/callback');
  assert.equal(winParsed.searchParams.get('response_type'), 'code');
  assert.equal(winParsed.searchParams.get('scope'), defaultScopes);
  assert.equal(winParsed.searchParams.get('state'), 'state1234');

  const injectedUrl = 'https://auth.polar.com/oauth/authorize?client_id=a&state=1" && calc.exe';
  const winInjected = browserOpenCommand(injectedUrl, 'win32');
  assert.equal(winInjected.command, 'rundll32');
  assert.equal(winInjected.args.length, 2);
  assert.equal(winInjected.args[0], 'url.dll,FileProtocolHandler');
  assert.doesNotMatch(winInjected.args[1], /[\s"]/, 'Windows browser URL argument must percent-encode spaces and quotes');

  assert.deepEqual(browserOpenCommand(authUrl, 'darwin'), { command: 'open', args: [authUrl] });
  assert.deepEqual(browserOpenCommand(authUrl, 'linux'), { command: 'xdg-open', args: [authUrl] });
  assert.throws(
    () => browserOpenCommand('file:///C:/Windows/System32/calc.exe', 'win32'),
    /Unsupported browser URL protocol/
  );
  assert.throws(
    () => browserOpenCommand('javascript:alert(1)', 'win32'),
    /Unsupported browser URL protocol/
  );

  const doctor = spawnSync(process.execPath, ['dist/index.js', 'doctor', '--json'], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: dir
    }
  });
  assert.equal(doctor.status, 0, doctor.stderr);
  const doctorPayload = JSON.parse(doctor.stdout);
  assert.equal(doctorPayload.ok, false);
  assert.ok(doctorPayload.next_steps.some((step) => step.includes('POLAR_CLIENT_ID')));

  const typo = spawnSync(process.execPath, ['dist/index.js', 'docter'], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: dir
    }
  });
  assert.equal(typo.status, 1);
  assert.match(typo.stderr, /Unknown command: docter/);

  const authWithoutEnv = spawnSync(process.execPath, ['dist/index.js', 'auth', '--no-open'], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: dir
    }
  });
  assert.equal(authWithoutEnv.status, 1);
  assert.match(authWithoutEnv.stderr, /Missing required POLAR environment variables/);
  assert.doesNotMatch(authWithoutEnv.stderr, new RegExp('at .*dist/'));

  const setup = spawnSync(process.execPath, [
    'dist/index.js',
    'setup',
    '--client',
    'generic',
    '--client-id',
    'client-id-from-setup',
    '--client-secret',
    'client-secret-from-setup',
    '--redirect-uri',
    'http://127.0.0.1:4567/callback',
    '--privacy-mode',
    'summary',
    '--cache',
    'sqlite',
    '--no-auth',
    '--json'
  ], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: dir
    }
  });
  assert.equal(setup.status, 0, setup.stderr);
  const setupPayload = JSON.parse(setup.stdout);
  assert.equal(setupPayload.ok, true);
  assert.match(setupPayload.config_path, /config\.json$/);
  assert.match(setupPayload.client_config_path, /generic\.json$/);

  const configPath = join(dir, '.polar-mcp', 'config.json');
  const configMode = (statSync(configPath).mode & 0o777).toString(8);
  assert.equal(configMode, '600');
  const savedConfig = JSON.parse(readFileSync(configPath, 'utf8'));
  assert.equal(savedConfig.POLAR_CLIENT_ID, 'client-id-from-setup');
  assert.equal(savedConfig.POLAR_CLIENT_SECRET, 'client-secret-from-setup');
  assert.equal(savedConfig.POLAR_SCOPES, defaultScopes);
  assert.equal(savedConfig.POLAR_PRIVACY_MODE, 'summary');
  assert.equal(savedConfig.POLAR_CACHE, 'sqlite');

  const doctorAfterSetup = spawnSync(process.execPath, ['dist/index.js', 'doctor', '--json'], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: dir
    }
  });
  assert.equal(doctorAfterSetup.status, 0, doctorAfterSetup.stderr);
  const doctorAfterSetupPayload = JSON.parse(doctorAfterSetup.stdout);
  assert.deepEqual(doctorAfterSetupPayload.missing_env, []);
  assert.equal(doctorAfterSetupPayload.config.source, 'local_config');
  assert.equal(doctorAfterSetupPayload.automatic_auth_supported, true);
  assert.ok(doctorAfterSetupPayload.next_steps.some((step) => step.includes('auth')));

  console.log(JSON.stringify({ ok: true, cli_ux: true, doctor: true, status: true, auth_plan: true, browser_open: true, setup: true }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
