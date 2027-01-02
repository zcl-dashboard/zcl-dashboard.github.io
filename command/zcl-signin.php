<?php
/* ZCL: sign in to the Command Centre with a Windows username and password, and change that password (/password).
   Runs on the office server only. The password goes from this page to the domain controller over an encrypted
   connection and nowhere else: it is never stored, logged or sent to the internet. After a good sign-in the
   Command Centre is told only the username, full name and department, and gives back a one-time code. */
declare(strict_types=1);
const CONF = '/etc/zcl-signin.json', STATE = '/var/lib/zcl-signin', MAX_USER = 4, MAX_IP = 25, WINDOW = 900;
$cli = PHP_SAPI === 'cli';
$C = json_decode((string) @file_get_contents(getenv('ZCL_SIGNIN_CONF') ?: CONF), true);
if (!$C) { http_response_code(500); exit("Not set up yet.\n"); }

function directory(array $C) {
    ldap_set_option(null, LDAP_OPT_X_TLS_CACERTFILE, $C['dc_cert']);
    ldap_set_option(null, LDAP_OPT_X_TLS_REQUIRE_CERT, LDAP_OPT_X_TLS_DEMAND);
    $l = ldap_connect('ldaps://' . $C['dc_host'] . ':636');
    ldap_set_option($l, LDAP_OPT_PROTOCOL_VERSION, 3); ldap_set_option($l, LDAP_OPT_REFERRALS, 0);
    ldap_set_option($l, LDAP_OPT_NETWORK_TIMEOUT, 8); ldap_set_option($l, LDAP_OPT_TIMELIMIT, 8);
    return $l;
}
// The reading account: looks up who is due, and lets someone in whose password has just expired. It has no special rights
function reader(array $C) {
    $l = directory($C);
    if (empty($C['reader']) || !@ldap_bind($l, $C['netbios'] . '\\' . $C['reader'], $C['reader_pass'])) throw new RuntimeException('reading account: ' . ldap_error($l));
    return $l;
}
// Everyone in the password group who can sign in and whose password is meant to expire
function members(array $C): array {
    $l = reader($C); $f = ldap_escape($C['pw_group'], '', LDAP_ESCAPE_FILTER);
    $q = @ldap_search($l, $C['base'], "(&(objectCategory=group)(cn=$f))", ['cn'], 0, 2); $g = $q ? ldap_get_entries($l, $q) : ['count' => 0];
    if ($g['count'] !== 1) throw new RuntimeException('the group "' . $C['pw_group'] . '" was not found');
    $q = @ldap_search($l, $C['base'], '(&(objectCategory=person)(objectClass=user)(!(userAccountControl:1.2.840.113556.1.4.803:=2))(!(userAccountControl:1.2.840.113556.1.4.803:=65536))(memberOf:1.2.840.113556.1.4.1941:=' . ldap_escape($g[0]['dn'], '', LDAP_ESCAPE_FILTER) . '))',
        ['samaccountname', 'displayname', 'cn', 'mail', 'pwdlastset'], 0, 0);
    if (!$q) throw new RuntimeException('people could not be read: ' . ldap_error($l));
    $out = []; $e = ldap_get_entries($l, $q);
    for ($i = 0; $i < $e['count']; $i++) {
        if (!isset($e[$i]['pwdlastset'][0])) throw new RuntimeException('the reading account may not see when passwords were changed');
        $t = (int) $e[$i]['pwdlastset'][0]; // 0 = must choose a new one at the next sign-in
        $out[] = ['user' => $e[$i]['samaccountname'][0], 'name' => $e[$i]['displayname'][0] ?? $e[$i]['cn'][0], 'email' => $e[$i]['mail'][0] ?? '', 'exp' => $t ? intdiv($t, 10000000) - 11644473600 + $C['pw_days'] * 86400 : 0];
    }
    return $out;
}
function command(array $C, array $body): array {
    $c = curl_init($C['api']);
    curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode(['key' => $C['key']] + $body + ['action' => 'adLogin'], JSON_INVALID_UTF8_SUBSTITUTE), CURLOPT_HTTPHEADER => ['Content-Type: text/plain'],
        CURLOPT_FOLLOWLOCATION => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_TIMEOUT => 40]);
    $r = curl_exec($c);
    return ($r === false ? null : json_decode($r, true)) ?? ['ok' => false, 'error' => 'Your password is fine, but the Command Centre can’t be reached. Check the internet and try again.'];
}
if ($cli) { // used by the setup script
    if (($argv[1] ?? '') === '--check-dc') { $l = directory($C); $ok = @ldap_bind($l); echo $ok ? "ok\n" : 'no: ' . ldap_error($l) . "\n"; exit($ok ? 0 : 1); }
    if (($argv[1] ?? '') === '--check-key') { $r = command($C, ['test' => true, 'url' => $C['url']]); echo !empty($r['ok']) ? "ok\n" : 'no: ' . ($r['error'] ?? '?') . "\n"; exit(!empty($r['ok']) ? 0 : 1); }
    if (($argv[1] ?? '') === '--check-reader') { try { $m = members($C); echo 'ok ', count($m), "\n"; exit(0); } catch (Throwable $x) { echo 'no: ', $x->getMessage(), "\n"; exit(1); } }
    if (($argv[1] ?? '') === '--remind') { // twice a day, from cron. The Command Centre decides who gets an email, and sends it
        try { $r = command($C, ['action' => 'pwPush', 'people' => members($C)]); } catch (Throwable $x) { $r = ['error' => $x->getMessage()]; }
        echo !empty($r['ok']) ? "Checked {$r['people']} people, sent {$r['sent']} reminders.\n" : 'Not done: ' . ($r['error'] ?? '?') . "\n"; exit(!empty($r['ok']) ? 0 : 1);
    }
    exit(1);
}

// Counts wrong tries here, so this page can't be used to guess passwords or to lock people out of Windows
function tries(string $k, ?int $set = null): int {
    $f = STATE . '/' . hash('sha256', $k); $v = @json_decode((string) @file_get_contents($f), true);
    $n = $v && $v[1] > time() ? (int) $v[0] : 0;
    if ($set === null) return $n;
    if ($set === 0) { @unlink($f); return 0; }
    file_put_contents($f, json_encode([$n + 1, $n ? $v[1] : time() + WINDOW]), LOCK_EX); return $n + 1;
}
function plain(string $u): string { $u = strtolower(trim($u)); if (str_contains($u, '\\')) $u = substr($u, strrpos($u, '\\') + 1); return explode('@', $u)[0]; }
function signIn(array $C, string $user, string $pass, string $ip): array {
    $user = plain($user);
    if (!preg_match('/^[a-z0-9][a-z0-9._ -]{0,63}$/', $user) || $pass === '' || strlen($pass) > 256 || str_contains($pass, "\0")) return ['error' => 'Enter your Windows username and password.'];
    if (tries("u:$user") >= MAX_USER || tries("i:$ip") >= MAX_IP) return ['error' => 'Too many wrong tries. Wait 15 minutes, or ask IT.'];
    $l = directory($C);
    if (!@ldap_bind($l, $C['netbios'] . '\\' . $user, $pass)) {
        $n = ldap_errno($l); ldap_get_option($l, LDAP_OPT_DIAGNOSTIC_MESSAGE, $d);
        if ($n !== 49) { error_log("domain controller: " . ldap_error($l)); return ['error' => 'The domain controller isn’t answering. Try again in a minute, or tell IT.']; }
        preg_match('/data ([0-9a-f]+)/i', (string) $d, $m);
        $why = ['532' => 'Your Windows password has expired. Use “Change my Windows password” below, then come back.', '773' => 'Choose a new Windows password first, with “Change my Windows password” below.',
            '533' => 'This Windows account is switched off. Ask IT.', '701' => 'This Windows account has expired. Ask IT.', '775' => 'This Windows account is locked. Wait a while, or ask IT to unlock it.'][$m[1] ?? ''] ?? null;
        if (!$why) { tries("u:$user", 1); tries("i:$ip", 1); }
        return ['error' => $why ?? 'Wrong username or password.'];
    }
    tries("u:$user", 0);
    $q = @ldap_search($l, $C['base'], '(&(objectCategory=person)(sAMAccountName=' . ldap_escape($user, '', LDAP_ESCAPE_FILTER) . '))', ['displayname', 'cn', 'department'], 0, 2);
    $e = $q ? ldap_get_entries($l, $q) : ['count' => 0]; @ldap_unbind($l);
    if ($e['count'] !== 1) return ['error' => 'Signed in, but your details couldn’t be read. Tell IT.'];
    $r = command($C, ['user' => $user, 'name' => $e[0]['displayname'][0] ?? $e[0]['cn'][0] ?? $user, 'dep' => $e[0]['department'][0] ?? '']);
    if (empty($r['ok']) || !preg_match('/^[0-9a-f-]{72}$/', (string) ($r['code'] ?? ''))) return ['error' => $r['error'] ?? 'Something went wrong. Try again.'];
    return ['code' => $r['code']];
}

/* Changing a password: the current one has to be right, and the domain controller applies its own rules (length, history).
   An expired password can still be changed here: the domain controller only says "expired" when the password itself was right. */
function changePass(array $C, string $user, string $old, string $new, string $again, string $ip): array {
    $user = plain($user); $min = (int) ($C['pw_min'] ?? 10);
    if (!preg_match('/^[a-z0-9][a-z0-9._ -]{0,63}$/', $user) || $old === '') return ['error' => 'Enter your Windows username and current password.'];
    foreach ([$old, $new] as $x) if (strlen($x) > 256 || preg_match('/[\x00-\x1f]/', $x) || !mb_check_encoding($x, 'UTF-8')) return ['error' => 'That password can’t be used. Choose another one.'];
    if ($new !== $again) return ['error' => 'The two new passwords are not the same. Type them again.'];
    if (mb_strlen($new) < $min) return ['error' => "Use at least $min characters for the new password."];
    if ($new === $old) return ['error' => 'The new password has to be different from the current one.'];
    if (stripos($new, $user) !== false && strlen($user) > 2) return ['error' => 'Don’t use your username in the password.'];
    if (preg_match('/[a-z]/', $new) + preg_match('/[A-Z]/', $new) + preg_match('/\d/', $new) + preg_match('/[^a-zA-Z0-9]/', $new) < 3) return ['error' => 'Mix at least three of these: small letters, capital letters, numbers, symbols or spaces.'];
    if (tries("u:$user") >= MAX_USER || tries("i:$ip") >= MAX_IP) return ['error' => 'Too many wrong tries. Wait 15 minutes, or ask IT.'];
    $l = directory($C); $down = ['error' => 'The domain controller isn’t answering. Your password was not changed. Try again in a minute, or tell IT.'];
    if (!@ldap_bind($l, $C['netbios'] . '\\' . $user, $old)) {
        if (ldap_errno($l) !== 49) { error_log('domain controller: ' . ldap_error($l)); return $down; }
        ldap_get_option($l, LDAP_OPT_DIAGNOSTIC_MESSAGE, $d); preg_match('/data ([0-9a-f]+)/i', (string) $d, $m);
        if (!in_array($m[1] ?? '', ['532', '773'], true)) {
            $why = ['533' => 'This Windows account is switched off. Ask IT.', '701' => 'This Windows account has expired. Ask IT.', '775' => 'This Windows account is locked. Wait a while, or ask IT to unlock it.'][$m[1] ?? ''] ?? null;
            if (!$why) { tries("u:$user", 1); tries("i:$ip", 1); }
            return ['error' => $why ?? 'Wrong username or current password.'];
        }
        try { $l = reader($C); } catch (Throwable $x) { error_log($x->getMessage()); return $down; }
    }
    $q = @ldap_search($l, $C['base'], '(&(objectCategory=person)(sAMAccountName=' . ldap_escape($user, '', LDAP_ESCAPE_FILTER) . '))', ['cn'], 0, 2); $e = $q ? ldap_get_entries($l, $q) : ['count' => 0];
    if ($e['count'] !== 1) return ['error' => 'Your account couldn’t be read. Your password was not changed. Tell IT.'];
    $w = fn (string $x): string => mb_convert_encoding("\"$x\"", 'UTF-16LE', 'UTF-8');
    // Take the old one away and add the new one, together: that is a change by the person, not a reset
    if (!@ldap_modify_batch($l, $e[0]['dn'], [['attrib' => 'unicodePwd', 'modtype' => LDAP_MODIFY_BATCH_REMOVE, 'values' => [$w($old)]], ['attrib' => 'unicodePwd', 'modtype' => LDAP_MODIFY_BATCH_ADD, 'values' => [$w($new)]]])) {
        ldap_get_option($l, LDAP_OPT_DIAGNOSTIC_MESSAGE, $d); $d = (string) $d; $n = ldap_errno($l);
        if (stripos($d, '00000056') !== false) { tries("u:$user", 1); tries("i:$ip", 1); return ['error' => 'Wrong username or current password.']; }
        if ($n === 19 || $n === 53) return ['error' => 'The domain controller didn’t accept that password. Choose one you haven’t used before, without your name in it.'];
        if ($n === 50) return ['error' => 'This account isn’t allowed to change its own password. Ask IT.'];
        error_log("password change refused ($n)"); return ['error' => 'Your password was not changed. Try again, or tell IT.'];
    }
    tries("u:$user", 0); return ['ok' => true];
}

$n = base64_encode(random_bytes(12));
header("Content-Security-Policy: default-src 'none'; style-src 'nonce-$n'; form-action 'self' " . preg_replace('~^(https?://[^/]+).*~', '$1', $C['home']) . "; frame-ancestors 'none'; base-uri 'none'");
header('Cache-Control: no-store'); header('Referrer-Policy: no-referrer'); header('X-Content-Type-Options: nosniff');
$err = ''; $user = ''; $done = false; $pw = !empty($C['reader']); $change = $pw && parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) === '/password'; $f = fn (string $k): string => is_string($_POST[$k] ?? null) ? $_POST[$k] : '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = $f('user'); $o = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($o !== '' && $o !== 'null' && parse_url($o, PHP_URL_HOST) !== parse_url($C['url'], PHP_URL_HOST)) $err = 'Open this page again and retry.';
    elseif ($change) { $r = changePass($C, $user, $f('pass'), $f('new'), $f('again'), $_SERVER['REMOTE_ADDR'] ?? ''); $done = isset($r['ok']); $err = $r['error'] ?? ''; }
    else {
        $r = signIn($C, $user, is_string($_POST['pass'] ?? null) ? $_POST['pass'] : '', $_SERVER['REMOTE_ADDR'] ?? '');
        if (isset($r['code'])) { header('Location: ' . $C['home'] . '#code=' . $r['code'], true, 303); exit; }
        $err = $r['error'];
    }
}
$h = fn (string $s): string => htmlspecialchars($s, ENT_QUOTES);
?><!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title><?= $change ? 'ZCL password' : 'ZCL sign in' ?></title>
<style nonce="<?= $n ?>">*{box-sizing:border-box}body{margin:0;background:#f3f5f9;color:#0f1f3d;font:16px/1.5 Inter,"Segoe UI",system-ui,sans-serif}header{background:#0f1f3d;color:#fff;padding:14px max(16px,5vw);font-weight:800;font-size:20px}header b{color:#e8b04b}
form{background:#fff;border:1px solid #cfd6e2;border-radius:12px;max-width:460px;margin:8vh auto 0;padding:28px}main{padding:0 16px}h1{margin:0 0 6px;font-size:32px;line-height:1.1}p{margin:0;color:#56627a}label{display:block;margin-top:16px;color:#56627a;font-size:15px}
input{display:block;width:100%;height:46px;margin-top:4px;padding:0 12px;border:1px solid #b9c3d3;border-radius:8px;font:inherit;color:inherit;background:#fff}button{margin-top:20px;height:46px;padding:0 20px;border:0;border-radius:8px;background:#0f1f3d;color:#fff;font:inherit;font-weight:600;cursor:pointer}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid #e8b04b;outline-offset:2px}.e{color:#b3261e;margin-top:14px;font-weight:600}.s{font-size:15px;margin-top:18px}a{color:#0f1f3d}</style></head>
<body><header>ZCL <b><?= $change ? 'password' : 'Command Centre' ?></b></header><main>
<?php if ($done) { ?><form><h1>Password changed</h1><p>Use your new password from now on.</p><p class="s"><b>On your work computer:</b> lock it with Windows + L, then unlock it with the new password while you are in the office or on the VPN.</p><p class="s"><b>On a laptop away from the office:</b> connect the VPN first, then lock and unlock.</p><p class="s"><a href="/">Go to the helpdesk sign-in</a></p></form>
<?php } elseif ($change) { ?><form method="post" action="/password"><h1>Change your Windows password</h1><p>The new one works straight away on your work computer and everywhere you use your Windows sign-in.</p>
<label>Windows username<input name="user" required maxlength="100" autocomplete="username" autocapitalize="none" spellcheck="false" value="<?= $h($user) ?>"<?= $user === '' ? ' autofocus' : '' ?>></label>
<label>Current password<input name="pass" type="password" required maxlength="256" autocomplete="current-password"<?= $user === '' ? '' : ' autofocus' ?>></label>
<label>New password<input name="new" type="password" required minlength="<?= (int) ($C['pw_min'] ?? 10) ?>" maxlength="256" autocomplete="new-password" aria-describedby="rule"></label>
<p class="s" id="rule">At least <?= (int) ($C['pw_min'] ?? 10) ?> characters, with small letters, capitals and a number or symbol. Three or four unrelated words are easy to remember and hard to guess.</p>
<label>New password again<input name="again" type="password" required maxlength="256" autocomplete="new-password"></label>
<?php if ($err !== '') { ?><p class="e" role="alert"><?= $h($err) ?></p><?php } ?><button>Change password</button><p class="s">Forgotten your current password? Ask IT.</p></form>
<?php } else { ?><form method="post" action="/"><h1>Sign in</h1><p>Use the same username and password as on your work computer.</p>
<label>Windows username<input name="user" required maxlength="100" autocomplete="username" autocapitalize="none" spellcheck="false" value="<?= $h($user) ?>"<?= $user === '' ? ' autofocus' : '' ?>></label>
<label>Windows password<input name="pass" type="password" required maxlength="256" autocomplete="current-password"<?= $user === '' ? '' : ' autofocus' ?>></label>
<?php if ($err !== '') { ?><p class="e" role="alert"><?= $h($err) ?></p><?php } ?><button>Sign in</button><p class="s">Have a PIN instead? <a href="<?= $h($C['home']) ?>">Sign in with your PIN</a></p><?php if ($pw) { ?><p class="s"><a href="/password">Change my Windows password</a></p><?php } ?></form><?php } ?></main></body></html>
