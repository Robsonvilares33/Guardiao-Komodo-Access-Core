const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const helper = path.resolve(__dirname, '../scripts/dev/gotrue-local.sh');
const helperSource = fs.readFileSync(helper, 'utf8');
const authArchiveSha = helperSource.match(/^    AUTH_ARCHIVE_SHA256=([a-f0-9]{64})$/m)?.[1];
const mailpitArchiveSha = helperSource.match(/^MAILPIT_ARCHIVE_SHA256=([a-f0-9]{64})$/m)?.[1];
assert.ok(authArchiveSha, 'GoTrue archive digest must be pinned');
assert.ok(mailpitArchiveSha, 'Mailpit archive digest must be pinned');

test('helper is one valid script without legacy download paths', () => {
  assert.equal((helperSource.match(/#!\/usr\/bin\/env bash/g) || []).length, 1);
  assert.doesNotMatch(helperSource, /releases\/latest/);
  assert.doesNotMatch(helperSource, /\|\s*tar\b/);
  const syntax = spawnSync('bash', ['-n', helper], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
});

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kac-gotrue-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(t, command, dir, extraEnv = {}) {
  return spawnSync('bash', [helper, command], {
    encoding: 'utf8',
    env: { ...process.env, GOTRUE_DIR: dir, ...extraEnv },
    timeout: 10_000,
  });
}

const verifyTarFunction = helperSource.match(/^verify_tar_paths\(\) \{[\s\S]*?^\}/m)?.[0];
assert.ok(verifyTarFunction, 'the helper must validate tar member types before extraction');
const publishInstallFunction = helperSource.match(/^publish_install\(\) \{[\s\S]*?^\}/m)?.[0];
assert.ok(publishInstallFunction, 'the helper must validate no-clobber publication results');

function checkTarArchive(archive, format, listing, extractDir) {
  const extract = extractDir
    ? `case "$2" in gz) tar -xzf "$1" -C "$4" ;; xz) tar -xJf "$1" -C "$4" ;; esac`
    : '';
  const script = `set -euo pipefail\nfail() { printf '%s\\n' "$*" >&2; exit 1; }\n${verifyTarFunction}\nverify_tar_paths "$1" "$2" "$3"\n${extract}`;
  const args = ['-c', script, 'test', archive, format, listing];
  if (extractDir) args.push(extractDir);
  return spawnSync('bash', args, { encoding: 'utf8', timeout: 5_000 });
}

function createTarArchive(source, archive, members) {
  const result = spawnSync('tar', ['-czf', archive, '-C', source, ...members], {
    encoding: 'utf8',
    timeout: 5_000,
  });
  assert.equal(result.status, 0, result.stderr);
}

test('rejects unknown GoTrue versions before creating the data directory', (t) => {
  const root = tempDir(t);
  const dataDir = path.join(root, 'must-not-exist');
  const result = run(t, 'check', dataDir, { GOTRUE_VERSION: '../../outside/v9' });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /sem pin\/digest conhecido/);
  assert.equal(fs.existsSync(dataDir), false);
});

test('check refuses legacy unversioned binaries instead of trusting them', (t) => {
  const dir = tempDir(t);
  for (const name of ['auth', 'mailpit']) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  }
  const result = run(t, 'check', dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Instalação GoTrue pinada ausente/);
  assert.equal(fs.existsSync(path.join(dir, 'auth')), true);
});

test('check rejects a tampered executable in the digest-versioned cache', (t) => {
  const dir = tempDir(t);
  const install = path.join(dir, `auth-v2.197.0-${authArchiveSha}`);
  fs.mkdirSync(install);
  fs.writeFileSync(path.join(install, 'auth'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const result = run(t, 'check', dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /não corresponde ao SHA-256 pinado/);
});

test('start fails closed before invoking sudo when pinned caches are absent', (t) => {
  const root = tempDir(t);
  const dataDir = path.join(root, 'data');
  const fakeBin = path.join(root, 'bin');
  const marker = path.join(root, 'sudo-was-called');
  fs.mkdirSync(fakeBin);
  const fakeSudo = path.join(fakeBin, 'sudo');
  fs.writeFileSync(fakeSudo, `#!/bin/sh\nprintf called > '${marker}'\n`, { mode: 0o700 });
  const result = run(t, 'start', dataDir, {
    PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Instalação GoTrue pinada ausente/);
  assert.equal(fs.existsSync(marker), false);
});


test('check gives a recovery action for an empty residual installation directory', (t) => {
  const dir = tempDir(t);
  const install = path.join(dir, `auth-v2.197.0-${authArchiveSha}`);
  fs.mkdirSync(install);
  const result = run(t, 'check', dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Inspecione e remova apenas esse cache local inválido/);
  assert.equal(fs.readdirSync(install).length, 0, 'check must not delete the residual directory');
});

test('no-clobber publication leaves an existing empty destination untouched', (t) => {
  const root = tempDir(t);
  const staging = path.join(root, 'staging');
  const target = path.join(root, 'final');
  fs.mkdirSync(staging);
  fs.writeFileSync(path.join(staging, 'auth'), 'staged');
  fs.mkdirSync(target);
  const result = spawnSync('mv', ['-Tn', '--', staging, target], { encoding: 'utf8' });
  assert.ok([0, 1].includes(result.status), `expected mv status 0 or 1, got ${result.status}: ${result.stderr}`);
  if (result.status === 1) assert.match(result.stderr, /not replacing/i);
  assert.equal(fs.existsSync(path.join(staging, 'auth')), true, 'losing staging must remain available for cleanup');
  assert.deepEqual(fs.readdirSync(target), [], 'an empty residual target must not be replaced');
  assert.match(helperSource, /publish_install "\$payload" "\$AUTH_INSTALL" "GoTrue" verify_auth_install/);
  assert.match(helperSource, /publish_install "\$payload" "\$MAILPIT_INSTALL" "Mailpit" verify_mailpit_install/);
});

function runSyntheticPublish(root, payload, target) {
  const fakeBin = path.join(root, 'fake-bin');
  fs.mkdirSync(fakeBin);
  fs.writeFileSync(path.join(fakeBin, 'mv'), '#!/bin/sh\nprintf "mv: not replacing %s\n" "$4" >&2\nexit 1\n', { mode: 0o700 });
  const script = `set -euo pipefail
fail() { printf '%s\\n' "$*" >&2; exit 1; }
path_exists() { [[ -e "$1" || -L "$1" ]]; }
${publishInstallFunction}
payload=$1
target=$2
verify_winner() { [[ -f "$target/winner" ]]; }
publish_install "$payload" "$target" synthetic verify_winner
`;
  return spawnSync('bash', ['-c', script, 'test', payload, target], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}` },
    timeout: 5_000,
  });
}

test('publisher accepts a no-clobber collision only after validating the winner', (t) => {
  const root = tempDir(t);
  const payload = path.join(root, 'payload');
  const target = path.join(root, 'final');
  fs.mkdirSync(payload);
  fs.writeFileSync(path.join(payload, 'staged'), 'staged');
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'winner'), 'verified');
  const result = runSyntheticPublish(root, payload, target);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /not replacing/i);
  assert.equal(fs.readFileSync(path.join(target, 'winner'), 'utf8'), 'verified');
  assert.equal(fs.existsSync(path.join(payload, 'staged')), true);
});

test('publisher rejects an invalid destination after a no-clobber collision', (t) => {
  const root = tempDir(t);
  const payload = path.join(root, 'payload');
  const target = path.join(root, 'final');
  fs.mkdirSync(payload);
  fs.writeFileSync(path.join(payload, 'staged'), 'staged');
  fs.mkdirSync(target);
  const result = runSyntheticPublish(root, payload, target);
  assert.equal(result.status, 1);
  assert.equal(fs.existsSync(path.join(payload, 'staged')), true);
  assert.equal(fs.readdirSync(target).length, 0);
});

test('publisher diagnoses mv failure when no destination appears', (t) => {
  const root = tempDir(t);
  const payload = path.join(root, 'payload');
  const target = path.join(root, 'final');
  fs.mkdirSync(payload);
  fs.writeFileSync(path.join(payload, 'staged'), 'staged');
  const result = runSyntheticPublish(root, payload, target);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /mv exit 1/);
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.existsSync(path.join(payload, 'staged')), true);
});

test('setup lock serializes publishers without nesting staging', (t) => {
  const root = tempDir(t);
  const script = `
set -euo pipefail
root=$1
publish_one() {
  local id=$1 stage
  (
    exec 9>"$root/.setup.lock"
    flock -w 2 9
    if [[ ! -e "$root/final" ]]; then
      stage=$(mktemp -d "$root/.stage.XXXXXX")
      printf '%s' "$id" > "$stage/auth"
      sleep 0.05
      mv -Tn -- "$stage" "$root/final"
      [[ ! -e "$stage" ]] && rm -rf -- "$stage"
    fi
  )
}
publish_one first & p1=$!
publish_one second & p2=$!
wait "$p1"
wait "$p2"
test -f "$root/final/auth"
test "$(find "$root/final" -mindepth 1 -maxdepth 1 | wc -l)" -eq 1
`;
  const result = spawnSync('bash', ['-c', script, 'test', root], { encoding: 'utf8', timeout: 5_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readdirSync(path.join(root, 'final')).join(','), 'auth');
  assert.match(helperSource, /flock -w 120 9/);
});

test('flock is released if setup is interrupted before publication', (t) => {
  const root = tempDir(t);
  const lock = path.join(root, 'setup.lock');
  const interrupted = spawnSync('bash', ['-c', 'exec 9>"$1"; flock 9; kill -KILL $$', 'test', lock], {
    encoding: 'utf8',
    timeout: 2_000,
  });
  assert.equal(interrupted.signal, 'SIGKILL');
  const retry = spawnSync('bash', ['-c', 'exec 9>"$1"; flock -w 1 9', 'test', lock], {
    encoding: 'utf8',
    timeout: 2_000,
  });
  assert.equal(retry.status, 0, retry.stderr);
});

test('tar validation permits only regular files and directories', (t) => {
  const root = tempDir(t);
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'migrations'), { recursive: true });
  fs.writeFileSync(path.join(source, 'auth'), 'synthetic binary');
  fs.writeFileSync(path.join(source, 'migrations', '001.sql'), 'select 1;');
  const archive = path.join(root, 'valid.tar.gz');
  const listing = path.join(root, 'members.txt');
  createTarArchive(source, archive, ['.']);

  const result = checkTarArchive(archive, 'gz', listing);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(`${listing}.verbose`), false, 'successful validation removes its temporary verbose listing');
});

test('tar validation accepts GoTrue’s gotrue-to-auth alias', (t) => {
  const root = tempDir(t);
  const source = path.join(root, 'source');
  const extraction = path.join(root, 'staging');
  fs.mkdirSync(source);
  fs.mkdirSync(extraction);
  fs.writeFileSync(path.join(source, 'auth'), 'synthetic binary', { mode: 0o700 });
  fs.symlinkSync('auth', path.join(source, 'gotrue'));
  const archive = path.join(root, 'gotrue-alias.tar.gz');
  const listing = path.join(root, 'members.txt');
  createTarArchive(source, archive, ['auth', 'gotrue']);

  const result = checkTarArchive(archive, 'gz', listing, extraction);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readlinkSync(path.join(extraction, 'gotrue')), 'auth');
  assert.equal(fs.readFileSync(path.join(extraction, 'auth'), 'utf8'), 'synthetic binary');
});

test('tar validation rejects symlink traversal before extraction', (t) => {
  const root = tempDir(t);
  const source = path.join(root, 'source');
  const outside = path.join(root, 'outside');
  const extraction = path.join(root, 'staging');
  fs.mkdirSync(source);
  fs.mkdirSync(outside);
  fs.mkdirSync(extraction);
  const outsideFile = path.join(outside, 'pwn.txt');
  fs.writeFileSync(outsideFile, 'archive payload');
  fs.symlinkSync(outside, path.join(source, 'link'), 'dir');
  const archive = path.join(root, 'symlink.tar.gz');
  const listing = path.join(root, 'members.txt');
  createTarArchive(source, archive, ['link', 'link/pwn.txt']);
  fs.writeFileSync(outsideFile, 'must remain untouched');

  const result = checkTarArchive(archive, 'gz', listing, extraction);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Symlink inesperado no tar/);
  assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'must remain untouched');
  assert.deepEqual(fs.readdirSync(extraction), [], 'the archive must not be extracted after validation fails');
});

test('tar validation rejects hard links', (t) => {
  const root = tempDir(t);
  const source = path.join(root, 'source');
  fs.mkdirSync(source);
  const original = path.join(source, 'original');
  fs.writeFileSync(original, 'synthetic');
  fs.linkSync(original, path.join(source, 'alias'));
  const archive = path.join(root, 'hardlink.tar.gz');
  const listing = path.join(root, 'members.txt');
  createTarArchive(source, archive, ['original', 'alias']);

  const result = checkTarArchive(archive, 'gz', listing);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Tipo de membro tar não permitido \(h\)/);
});

test('tar validation rejects setuid, setgid and sticky mode bits', (t) => {
  const root = tempDir(t);
  const listing = path.join(root, 'members.txt');
  for (const [name, mode, isDirectory] of [
    ['setuid', 0o4755, false],
    ['setgid', 0o2755, false],
    ['sticky', 0o1777, true],
  ]) {
    const source = path.join(root, name);
    fs.mkdirSync(source);
    const special = path.join(source, name);
    if (isDirectory) fs.mkdirSync(special);
    else fs.writeFileSync(special, 'synthetic');
    fs.chmodSync(special, mode);
    const archive = path.join(root, `${name}.tar.gz`);
    createTarArchive(source, archive, [name]);

    const result = checkTarArchive(archive, 'gz', listing);
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, /Bits especiais setuid\/setgid\/sticky não permitidos/, name);
  }
});

test('waits for both loopback health endpoints before reporting ready', async (t) => {
  const root = tempDir(t);
  const fakeBin = path.join(root, 'bin');
  const calls = path.join(root, 'curl-calls');
  fs.mkdirSync(fakeBin);
  fs.writeFileSync(path.join(fakeBin, 'curl'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$CURL_CALLS"\nexit 0\n`, { mode: 0o700 });
  const healthFunction = helperSource.match(/^wait_for_health\(\) \{[\s\S]*?^\}/m)?.[0];
  assert.ok(healthFunction, 'the helper must define wait_for_health');

  const startSleeper = async () => {
    const child = spawn('sleep', ['30'], { stdio: 'ignore' });
    t.after(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    return child;
  };
  const [gotrue, mailpit] = await Promise.all([startSleeper(), startSleeper()]);
  const script = `${healthFunction}\nDIR="$1"\nwait_for_health "$2" "$3"`;
  const result = spawnSync('bash', ['-c', script, 'test', root, String(gotrue.pid), String(mailpit.pid)], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`, CURL_CALLS: calls },
    timeout: 5_000,
  });
  gotrue.kill('SIGTERM');
  mailpit.kill('SIGTERM');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /prontos/);
  const requested = fs.readFileSync(calls, 'utf8');
  assert.match(requested, /http:\/\/127\.0\.0\.1:9999\/health/);
  assert.match(requested, /http:\/\/127\.0\.0\.1:8025\/readyz/);
});
