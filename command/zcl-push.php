<?php
/* ZCL: sends the LibreNMS devices and alerts, and the GLPI computers, to the ZCL Command Centre every 5 minutes.
   Runs on the Ubuntu server as the "librenms" user. It only READS the two databases, and only
   sends the fields listed below: no SNMP names, passwords or other settings leave the server.
   Install or change the key:  sudo php zcl-push.php --setup     Newer version, same key:  sudo php zcl-push.php --update     Try it by hand:  sudo php /opt/zcl/zcl-push.php */
const API = 'https://script.google.com/macros/s/AKfycbxeV9fLTBAJ9xSB8KZWYq-DB3zPGjwtvpvU5UoGFDiHfbP0gWQjLvYVNpGlu7RQIM4aow/exec';
const KEY_FILE = '/etc/zcl-push.key';
const ENV_FILE = '/opt/librenms/.env';
const GLPI_DB = 'glpi';
// The only GLPI tables this script may look into (read-only)
const GLPI_TABLES = ['computers', 'computertypes', 'computermodels', 'manufacturers', 'operatingsystems', 'items_operatingsystems', 'items_devicememories', 'items_disks', 'networkports', 'networknames', 'ipaddresses', 'domains', 'domains_items'];

function stop(string $m): never { fwrite(STDERR, date('Y-m-d H:i:s') . " $m\n"); exit(1); }

function send(array $body): array {
    $c = curl_init(getenv('ZCL_API') ?: API);
    curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode($body, JSON_INVALID_UTF8_SUBSTITUTE), CURLOPT_HTTPHEADER => ['Content-Type: text/plain'],
        CURLOPT_FOLLOWLOCATION => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 15, CURLOPT_TIMEOUT => 60]);
    $r = curl_exec($c);
    if ($r === false) stop('Could not reach the Command Centre: ' . curl_error($c));
    return json_decode($r, true) ?? stop('The Command Centre sent an answer that could not be read.');
}

function db(): PDO {
    $e = [];
    foreach (@file(getenv('ZCL_ENV') ?: ENV_FILE, FILE_IGNORE_NEW_LINES) ?: stop('Cannot read ' . ENV_FILE) as $l)
        if (preg_match('/^\s*(DB_\w+)\s*=\s*(.*?)\s*$/', $l, $m)) $e[$m[1]] = preg_replace('/^([\'"])(.*)\1$/', '$2', $m[2]);
    return new PDO(getenv('ZCL_DSN') ?: 'mysql:charset=utf8mb4;host=' . ($e['DB_HOST'] ?? 'localhost') . ';dbname=' . ($e['DB_DATABASE'] ?? 'librenms'),
        $e['DB_USERNAME'] ?? 'librenms', $e['DB_PASSWORD'] ?? '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
}

function collect(): array {
    try {
        $db = db();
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
    $out = ['devices' => $devices, 'alerts' => $alerts];
    // Trouble with GLPI must never hold back network news
    try { $out['computers'] = computers($db); } catch (PDOException $x) { fwrite(STDERR, 'GLPI computers left out: ' . $x->getMessage() . "\n"); }
    return $out;
}

function computers(PDO $db): array {
    $g = GLPI_DB . '.glpi_';
    $list = $db->query("SELECT c.id, c.name, c.serial, c.contact AS user, m.name AS maker, o.name AS model, t.name AS kind, UNIX_TIMESTAMP(c.last_inventory_update) * 1000 AS seen,
        (SELECT s.name FROM {$g}items_operatingsystems i JOIN {$g}operatingsystems s ON s.id = i.operatingsystems_id WHERE i.itemtype = 'Computer' AND i.items_id = c.id AND i.is_deleted = 0 ORDER BY i.id DESC LIMIT 1) AS os,
        (SELECT x.name FROM {$g}domains_items i JOIN {$g}domains x ON x.id = i.domains_id WHERE i.itemtype = 'Computer' AND i.items_id = c.id AND i.is_deleted = 0 ORDER BY i.id DESC LIMIT 1) AS domain,
        (SELECT SUM(i.size) FROM {$g}items_devicememories i WHERE i.itemtype = 'Computer' AND i.items_id = c.id AND i.is_deleted = 0) AS ram,
        (SELECT ROUND(100 * (1 - i.freesize / i.totalsize)) FROM {$g}items_disks i WHERE i.itemtype = 'Computer' AND i.items_id = c.id AND i.is_deleted = 0 AND i.totalsize > 0 AND (i.mountpoint LIKE 'C:%' OR i.name LIKE 'C:%' OR i.mountpoint = '/') ORDER BY i.id LIMIT 1) AS disk
        FROM {$g}computers c LEFT JOIN {$g}manufacturers m ON m.id = c.manufacturers_id LEFT JOIN {$g}computermodels o ON o.id = c.computermodels_id LEFT JOIN {$g}computertypes t ON t.id = c.computertypes_id
        WHERE c.is_deleted = 0 AND c.is_template = 0 ORDER BY c.id LIMIT 500")->fetchAll();
    $net = [];
    foreach ($db->query("SELECT p.items_id AS id, a.name AS ip, p.mac FROM {$g}networkports p JOIN {$g}networknames n ON n.itemtype = 'NetworkPort' AND n.items_id = p.id AND n.is_deleted = 0
        JOIN {$g}ipaddresses a ON a.itemtype = 'NetworkName' AND a.items_id = n.id AND a.is_deleted = 0 WHERE p.itemtype = 'Computer' AND p.is_deleted = 0 AND a.version = 4 ORDER BY p.id") as $r) {
        if (preg_match('/^(127\.|169\.254\.|0\.)/', $r['ip'])) continue;
        // The office network wins over VPN and virtual adapters
        if (!isset($net[$r['id']]) || (str_starts_with($r['ip'], '192.168.88.') && !str_starts_with($net[$r['id']]['ip'], '192.168.88.'))) $net[$r['id']] = $r;
    }
    foreach ($list as &$c) {
        $k = $c['kind'] ?? '';
        $c['kind'] = preg_match('/server/i', (string) $c['os']) ? 'Server' : (preg_match('/laptop|notebook|portable|convertible|detachable|tablet/i', $k) ? 'Laptop' : 'Desktop');
        $c['ip'] = $net[$c['id']]['ip'] ?? ''; $c['mac'] = $net[$c['id']]['mac'] ?? '';
    }
    return $list;
}

// Lets the LibreNMS database user read (never change) the GLPI tables listed above
function allowGlpi(): void {
    [$u, $h] = explode('@', db()->query('SELECT CURRENT_USER()')->fetchColumn());
    $sql = implode('', array_map(fn ($t) => 'GRANT SELECT ON `' . GLPI_DB . "`.`glpi_$t` TO '" . addslashes($u) . "'@'" . addslashes($h) . "';", GLPI_TABLES));
    exec('mariadb -e ' . escapeshellarg($sql) . ' 2>&1', $o, $bad);
    echo $bad ? 'Could not open GLPI for reading: ' . implode(' ', $o) . "\n" : "GLPI computers can be read now.\n";
}

function install(): void {
    @mkdir('/opt/zcl', 0755, true);
    if (realpath(__FILE__) !== '/opt/zcl/zcl-push.php') copy(__FILE__, '/opt/zcl/zcl-push.php');
    chmod('/opt/zcl/zcl-push.php', 0644);
}

if (in_array('--setup', $argv, true)) {
    if (posix_geteuid() !== 0) stop('Run this with sudo.');
    echo 'Paste the connection key, then press Enter (it stays hidden): ';
    system('stty -echo'); $key = trim((string) fgets(STDIN)); echo "\n";
    // Typing stays hidden until the very end, and a second paste is thrown away, so the key can't show up on screen
    register_shutdown_function(function () { system('stty -icanon min 0 time 2'); while (($x = fread(STDIN, 4096)) !== false && $x !== '') {} system('stty icanon echo'); });
    if (!preg_match('/^zcl-[0-9a-f]{64}$/', $key)) stop('That is not a full key. Nothing was changed. Copy it again and retry.');
    $r = send(['action' => 'push', 'key' => $key, 'test' => true]);
    if (empty($r['ok'])) stop('The Command Centre refused the key: ' . ($r['error'] ?? '?') . ' Nothing was changed.');
    install(); allowGlpi();
    touch(KEY_FILE); chmod(KEY_FILE, 0640); chgrp(KEY_FILE, 'librenms'); file_put_contents(KEY_FILE, "$key\n");
    // Two minutes after each LibreNMS check, so the news is fresh
    file_put_contents('/etc/cron.d/zcl-push', "2-59/5 * * * * librenms /usr/bin/php /opt/zcl/zcl-push.php 2>&1 | /usr/bin/logger -t zcl-push\n");
    echo "Key accepted. Sending every 5 minutes from now on.\n";
}
if (in_array('--update', $argv, true)) {
    if (posix_geteuid() !== 0) stop('Run this with sudo.');
    if (!is_file(KEY_FILE)) stop('No connection key yet. Run it with --setup.');
    install(); allowGlpi();
}
$key = trim((string) @file_get_contents(getenv('ZCL_KEY') ?: KEY_FILE)) ?: stop('No connection key yet. Run it with --setup.');
$data = collect();
$r = send(['action' => 'push', 'key' => $key] + $data);
if (empty($r['ok'])) stop('Refused: ' . ($r['error'] ?? '?'));
echo 'Sent ' . count($data['devices']) . ' devices and ' . count($data['alerts']) . ' alerts' . (isset($data['computers']) ? ', and ' . count($data['computers']) . ' computers' : '') . ".\n";
