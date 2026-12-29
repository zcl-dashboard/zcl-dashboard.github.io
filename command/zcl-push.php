<?php
/* ZCL: sends the LibreNMS device list and alerts to the ZCL Command Centre every 5 minutes.
   Runs on the Ubuntu server as the "librenms" user. It only READS the LibreNMS database, and only
   sends the fields listed below: no SNMP names, passwords or other settings leave the server.
   Install or change the key:  sudo php zcl-push.php --setup     Try it by hand:  sudo php /opt/zcl/zcl-push.php */
const API = 'https://script.google.com/macros/s/AKfycbxeV9fLTBAJ9xSB8KZWYq-DB3zPGjwtvpvU5UoGFDiHfbP0gWQjLvYVNpGlu7RQIM4aow/exec';
const KEY_FILE = '/etc/zcl-push.key';
const ENV_FILE = '/opt/librenms/.env';

function stop(string $m): never { fwrite(STDERR, date('Y-m-d H:i:s') . " $m\n"); exit(1); }

function send(array $body): array {
    $c = curl_init(getenv('ZCL_API') ?: API);
    curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode($body, JSON_INVALID_UTF8_SUBSTITUTE), CURLOPT_HTTPHEADER => ['Content-Type: text/plain'],
        CURLOPT_FOLLOWLOCATION => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 15, CURLOPT_TIMEOUT => 60]);
    $r = curl_exec($c);
    if ($r === false) stop('Could not reach the Command Centre: ' . curl_error($c));
    return json_decode($r, true) ?? stop('The Command Centre sent an answer that could not be read.');
}

function collect(): array {
    $e = [];
    foreach (@file(getenv('ZCL_ENV') ?: ENV_FILE, FILE_IGNORE_NEW_LINES) ?: stop('Cannot read ' . ENV_FILE) as $l)
        if (preg_match('/^\s*(DB_\w+)\s*=\s*(.*?)\s*$/', $l, $m)) $e[$m[1]] = preg_replace('/^([\'"])(.*)\1$/', '$2', $m[2]);
    try {
        $db = new PDO(getenv('ZCL_DSN') ?: 'mysql:charset=utf8mb4;host=' . ($e['DB_HOST'] ?? 'localhost') . ';dbname=' . ($e['DB_DATABASE'] ?? 'librenms'),
            $e['DB_USERNAME'] ?? 'librenms', $e['DB_PASSWORD'] ?? '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
        // Hidden or muted in LibreNMS (disabled / ignore) stays out of here too
        $devices = $db->query("SELECT device_id AS id, COALESCE(NULLIF(display,''), NULLIF(sysName,''), hostname) AS name, hostname, INET6_NTOA(ip) AS ip, type, hardware, serial, os,
            status, status_reason AS reason, uptime, UNIX_TIMESTAMP(last_polled) * 1000 AS polled FROM devices WHERE disabled = 0 AND `ignore` = 0 ORDER BY device_id LIMIT 300")->fetchAll();
        // state 0 = fine, 2 = acknowledged in LibreNMS; everything else is a live alert
        $alerts = $db->query("SELECT a.id, a.device_id AS dev, r.name, r.severity FROM alerts a JOIN alert_rules r ON r.id = a.rule_id JOIN devices d ON d.device_id = a.device_id
            WHERE a.state NOT IN (0, 2) AND r.disabled = 0 AND d.disabled = 0 AND d.`ignore` = 0 ORDER BY a.id LIMIT 300")->fetchAll();
    } catch (PDOException $x) { stop('LibreNMS database: ' . $x->getMessage()); }
    foreach ($devices as &$d) {
        // LibreNMS names can contain template text like {{ $hostname }}: fall back to the address
        if (str_contains($d['name'], '{{')) $d['name'] = $d['hostname'];
        $d['ip'] = $d['ip'] ?: (filter_var($d['hostname'], FILTER_VALIDATE_IP) ?: '');
        unset($d['hostname']);
    }
    return ['devices' => $devices, 'alerts' => $alerts];
}

if (in_array('--setup', $argv, true)) {
    if (posix_geteuid() !== 0) stop('Run this with sudo.');
    echo 'Paste the connection key, then press Enter (it stays hidden): ';
    system('stty -echo'); $key = trim((string) fgets(STDIN)); system('stty echo'); echo "\n";
    if (!preg_match('/^zcl-[0-9a-f]{64}$/', $key)) stop('That is not a full key. Nothing was changed. Copy it again and retry.');
    $r = send(['action' => 'push', 'key' => $key, 'test' => true]);
    if (empty($r['ok'])) stop('The Command Centre refused the key: ' . ($r['error'] ?? '?') . ' Nothing was changed.');
    @mkdir('/opt/zcl', 0755, true);
    if (realpath(__FILE__) !== '/opt/zcl/zcl-push.php') copy(__FILE__, '/opt/zcl/zcl-push.php');
    chmod('/opt/zcl/zcl-push.php', 0644);
    touch(KEY_FILE); chmod(KEY_FILE, 0640); chgrp(KEY_FILE, 'librenms'); file_put_contents(KEY_FILE, "$key\n");
    // Two minutes after each LibreNMS check, so the news is fresh
    file_put_contents('/etc/cron.d/zcl-push', "2-59/5 * * * * librenms /usr/bin/php /opt/zcl/zcl-push.php 2>&1 | /usr/bin/logger -t zcl-push\n");
    echo "Key accepted. Sending every 5 minutes from now on.\n";
}
$key = trim((string) @file_get_contents(getenv('ZCL_KEY') ?: KEY_FILE)) ?: stop('No connection key yet. Run it with --setup.');
$data = collect();
$r = send(['action' => 'push', 'key' => $key] + $data);
if (empty($r['ok'])) stop('Refused: ' . ($r['error'] ?? '?'));
echo 'Sent ' . count($data['devices']) . ' devices and ' . count($data['alerts']) . " alerts.\n";
