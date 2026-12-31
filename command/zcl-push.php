<?php
/* ZCL: sends the LibreNMS devices and alerts, the GLPI computers, and how much internet each machine used, to the ZCL Command Centre every 5 minutes.
   Runs on the Ubuntu server as the "librenms" user. It only READS the two databases, and only
   sends the fields listed below: no SNMP names, passwords or other settings leave the server.
   Install or change the key:  sudo php zcl-push.php --setup     Newer version, same key:  sudo php zcl-push.php --update     Try it by hand:  sudo php /opt/zcl/zcl-push.php */
const API = 'https://script.google.com/macros/s/AKfycbxeV9fLTBAJ9xSB8KZWYq-DB3zPGjwtvpvU5UoGFDiHfbP0gWQjLvYVNpGlu7RQIM4aow/exec';
const KEY_FILE = '/etc/zcl-push.key';
const ENV_FILE = '/opt/librenms/.env';
const GLPI_DB = 'glpi';
const FLOWS = '/var/lib/zcl-usage', DAYS = '/var/lib/zcl-usage-days';
// The only GLPI tables this script may look into (read-only)
const GLPI_TABLES = ['computers', 'computertypes', 'computermodels', 'manufacturers', 'operatingsystems', 'items_operatingsystems', 'items_devicememories', 'items_disks', 'networkports', 'networknames', 'ipaddresses', 'domains', 'domains_items', 'softwares', 'softwareversions', 'items_softwareversions'];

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
    try { $out['computers'] = computers($db); if (!empty($GLOBALS['hereChecked'])) $out['here'] = true; } catch (PDOException $x) { fwrite(STDERR, 'GLPI computers left out: ' . $x->getMessage() . "\n"); }
    if (isset($out['computers'])) try { $out['apps'] = apps($db); } catch (PDOException $x) { fwrite(STDERR, 'Installed apps left out: ' . $x->getMessage() . "\n"); }
    if (is_dir(getenv('ZCL_DAYS') ?: DAYS)) try { $out['usage'] = usage($db, $devices); } catch (Throwable $x) { fwrite(STDERR, 'Usage left out: ' . $x->getMessage() . "\n"); }
    if (isset($out['computers'])) usedNet($out['computers']);
    try { $out['stats'] = stats($db, $devices); } catch (Throwable $x) { fwrite(STDERR, 'Traffic and CPU left out: ' . $x->getMessage() . "\n"); }
    try { $out['others'] = others($db, $devices, $out['computers'] ?? []); } catch (Throwable $x) { fwrite(STDERR, 'Other machines left out: ' . $x->getMessage() . "\n"); }
    try { $out['log'] = netLog($db); } catch (Throwable $x) { fwrite(STDERR, 'Outage history left out: ' . $x->getMessage() . "\n"); }
    return $out;
}

/* Every other machine on the network right now, for the Command Centre map: cameras, phones, printers and anything GLPI and LibreNMS don't know.
   Two ways in: it answered the knock on the office network (address and network card), or it used the internet through the Check Point
   in the last 15 minutes (address only, which also catches phones on the Wi-Fi). The maker comes from the network card's first half,
   looked up in LibreNMS's own list of makers. Only address, network card, maker and how it was seen leave the server. */
function others(PDO $db, array $devices, array $computers): array {
    $known = [];
    foreach ($GLOBALS['pcNet'] ?? [] as $rs) foreach ($rs as $r) { if ($r['mac']) $known[strtolower($r['mac'])] = 1; $known['ip ' . $r['ip']] = 1; }
    foreach ($computers as $c) if (!empty($c['ip'])) $known['ip ' . $c['ip']] = 1;
    foreach ($devices as $d) if (!empty($d['ip'])) $known['ip ' . $d['ip']] = 1;
    $list = [];
    foreach ($GLOBALS['neigh'] ?? [] as $mac => $ip) if (!isset($known[$mac]) && !isset($known["ip $ip"])) $list[$mac] = ['ip' => $ip, 'mac' => $mac, 'how' => 'lan'];
    $since = time() - 900; $seenIp = array_column($list, 'ip', 'ip');
    foreach ($GLOBALS['lastUse'] ?? [] as $k => $t) {
        if ($t < $since || isset($known[$k])) continue;
        if (str_starts_with($k, 'ip ')) { $ip = substr($k, 3); if (!isset($seenIp[$ip]) && !isset($known["ip $ip"])) { $list[$k] = ['ip' => $ip, 'mac' => '', 'how' => 'internet']; $seenIp[$ip] = 1; } }
        elseif (preg_match('/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/', $k) && !isset($list[$k])) $list[$k] = ['ip' => '', 'mac' => $k, 'how' => 'internet'];
    }
    $list = array_slice(array_values($list), 0, 400);
    $pre = array_values(array_unique(array_filter(array_map(fn ($o) => $o['mac'] ? str_replace(':', '', substr($o['mac'], 0, 8)) : '', $list))));
    $maker = [];
    if ($pre) try {
        $st = $db->prepare('SELECT LOWER(REPLACE(REPLACE(oui, ":", ""), "-", "")) AS o, vendor FROM vendor_ouis WHERE LOWER(REPLACE(REPLACE(oui, ":", ""), "-", "")) IN (' . implode(',', array_fill(0, count($pre), '?')) . ')');
        $st->execute($pre); foreach ($st as $r) $maker[$r['o']] = $r['vendor'];
    } catch (PDOException $x) {} // older LibreNMS without the makers list: makers stay blank
    foreach ($list as &$o) {
        $o['maker'] = $o['mac'] ? mb_substr((string) ($maker[str_replace(':', '', substr($o['mac'], 0, 8))] ?? ''), 0, 60) : '';
        // A network card whose second digit is 2, 6, A or E is a made-up one: phones and tablets use those on Wi-Fi
        $o['private'] = $o['mac'] !== '' && in_array($o['mac'][1], ['2', '6', 'a', 'e'], true);
    }
    unset($o);
    return $list;
}

/* LibreNMS's own record of every time a device stopped replying and came back, and every restart, since each device was added
   (kept for about 400 days), for the Command Centre's audit report. Only the device, its name, the times and LibreNMS's short
   restart note leave the server. Newer LibreNMS keeps outages in device_outages; older ones only in the event log, which is read instead. */
function netLog(PDO $db): array {
    $since = time() - 400 * 86400; $names = []; $added = [];
    foreach ($db->query("SELECT device_id AS id, COALESCE(NULLIF(display,''), NULLIF(sysName,''), hostname) AS name, hostname, UNIX_TIMESTAMP(inserted) AS added FROM devices") as $r) {
        $names[(int) $r['id']] = str_contains((string) $r['name'], '{{') ? $r['hostname'] : $r['name'];
        if ($r['added']) $added[(int) $r['id']] = (int) $r['added'];
    }
    $nm = fn ($id) => mb_substr((string) ($names[$id] ?? "Device $id"), 0, 60);
    $out = [];
    try {
        foreach ($db->query("SELECT device_id, going_down, up_again FROM device_outages WHERE going_down >= $since OR up_again IS NULL OR up_again >= $since ORDER BY going_down DESC LIMIT 3000") as $r)
            $out[] = [(int) $r['device_id'], $nm((int) $r['device_id']), (int) $r['going_down'], (int) ($r['up_again'] ?? 0)];
        $from = 'outages';
    } catch (PDOException $x) {
        // Older LibreNMS: pair "status changed to Down" with the next "to Up" for the same device
        $open = [];
        foreach ($db->query("SELECT device_id, UNIX_TIMESTAMP(datetime) AS t, message FROM eventlog WHERE datetime >= FROM_UNIXTIME($since) AND message LIKE 'Device status changed to %' ORDER BY datetime, event_id LIMIT 20000") as $r) {
            $d = (int) $r['device_id'];
            if (stripos($r['message'], 'changed to Down') !== false) { $open[$d] ??= (int) $r['t']; }
            elseif (isset($open[$d])) { $out[] = [$d, $nm($d), $open[$d], (int) $r['t']]; unset($open[$d]); }
        }
        foreach ($open as $d => $t) $out[] = [$d, $nm($d), $t, 0];
        usort($out, fn ($a, $b) => $b[2] <=> $a[2]); $out = array_slice($out, 0, 3000);
        $from = 'events';
    }
    $boot = [];
    foreach ($db->query("SELECT device_id, UNIX_TIMESTAMP(datetime) AS t, message FROM eventlog WHERE type = 'reboot' AND datetime >= FROM_UNIXTIME($since) ORDER BY datetime DESC LIMIT 500") as $r)
        $boot[] = [(int) $r['device_id'], $nm((int) $r['device_id']), (int) $r['t'], mb_substr(preg_replace('/\s+/', ' ', (string) $r['message']), 0, 80)];
    return ['outages' => $out, 'reboots' => $boot, 'added' => (object) $added, 'from' => $from];
}

/* Firewall readings for the 24-hour graphs: the firewall's CPU and the traffic on its internet port (LibreNMS's own 5-minute averages).
   The port named WAN or internet wins; otherwise the firewall's busiest port. Only three numbers leave the server. */
function stats(PDO $db, array $devices): array {
    $fw = array_values(array_filter(array_map(fn ($d) => $d['type'] === 'firewall' ? (int) $d['id'] : 0, $devices)));
    if (!$fw) return [];
    $in = implode(',', $fw); $out = [];
    $cpu = $db->query("SELECT AVG(processor_usage) FROM processors WHERE device_id IN ($in)")->fetchColumn();
    if ($cpu !== null && $cpu !== false) $out['cpu'] = round((float) $cpu, 1);
    $p = $db->query("SELECT port_id AS id, device_id AS dev, ifInOctets_rate AS i, ifOutOctets_rate AS o FROM ports WHERE device_id IN ($in) AND deleted = 0 AND disabled = 0 AND `ignore` = 0 AND ifOperStatus = 'up'
        ORDER BY (CONCAT_WS(' ', ifName, ifAlias, ifDescr) REGEXP 'wan|internet|isp') DESC, (COALESCE(ifInOctets_rate, 0) + COALESCE(ifOutOctets_rate, 0)) DESC LIMIT 1")->fetch();
    if ($p) { $out['down'] = round((float) $p['i'] * 8 / 1e6, 2); $out['up'] = round((float) $p['o'] * 8 / 1e6, 2); } // megabits per second
    // The last 7 days from LibreNMS's own history files (its 5-minute averages are kept that long), so the graphs and the audit report start full. The Command Centre uses what it doesn't have yet and ignores the rest.
    try { $out['back'] = back($db, $fw, $p ?: null); } catch (Throwable $x) { fwrite(STDERR, '24-hour history left out: ' . $x->getMessage() . "\n"); }
    if (empty($out['back'])) unset($out['back']);
    return $out;
}

/* Reads LibreNMS's history files for the firewall (read-only, with rrdtool): traffic on the same port as above and the CPU,
   averaged into 15-minute steps. Each step: [minutes since 1970, down Mbps x10, up Mbps x10, CPU %], -1 where there is no reading. */
function rrd(string $file, int $hours = 168): array {
    if (!is_file($file)) return [];
    $o = (string) shell_exec('rrdtool fetch ' . escapeshellarg($file) . ' AVERAGE -r 300 -s -' . $hours . 'h -e now 2>/dev/null');
    $rows = [];
    foreach (explode("\n", $o) as $l) if (preg_match('/^\s*(\d+):\s+(.*)$/', $l, $m)) $rows[(int) $m[1]] = array_map(fn ($v) => is_numeric($v) && !is_nan((float) $v) ? (float) $v : null, preg_split('/\s+/', trim($m[2])));
    return $rows;
}
function back(PDO $db, array $fw, ?array $port): array {
    $dir = getenv('ZCL_RRD') ?: '/opt/librenms/rrd';
    $host = []; foreach ($db->query('SELECT device_id, hostname FROM devices WHERE device_id IN (' . implode(',', $fw) . ')') as $r) $host[(int) $r['device_id']] = $r['hostname'];
    $b = []; // 15-minute step => [down bytes/s sum, up sum, n, cpu sum, n]
    $add = function (int $t, int $i, ?float $v) use (&$b) { if ($v === null) return; $k = intdiv($t, 900); $b[$k] ??= [0, 0, 0, 0, 0, 0]; $b[$k][$i] += $v; $b[$k][$i + 1]++; };
    if ($port && isset($host[(int) $port['dev']])) foreach (rrd("$dir/" . $host[(int) $port['dev']] . '/port-id' . (int) $port['id'] . '.rrd') as $t => $v) { $add($t, 0, $v[0] ?? null); $add($t, 2, $v[1] ?? null); }
    foreach ($host as $h) {
        $cpu = []; foreach (glob("$dir/$h/processor-*.rrd") ?: [] as $f) foreach (rrd($f) as $t => $v) if (isset($v[0])) $cpu[$t][] = $v[0];
        foreach ($cpu as $t => $l) $add($t, 4, array_sum($l) / count($l));
    }
    ksort($b); $out = [];
    foreach ($b as $k => $x) $out[] = [$k * 15, $x[1] ? (int) round($x[0] / $x[1] * 8 / 1e5) : -1, $x[3] ? (int) round($x[2] / $x[3] * 8 / 1e5) : -1, $x[5] ? (int) round($x[4] / $x[5]) : -1];
    return array_slice($out, -672); // 7 days: the 24-hour graphs use the last 96, the audit report keeps all of them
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
    $net = []; $all = [];
    foreach ($db->query("SELECT p.items_id AS id, a.name AS ip, p.mac FROM {$g}networkports p JOIN {$g}networknames n ON n.itemtype = 'NetworkPort' AND n.items_id = p.id AND n.is_deleted = 0
        JOIN {$g}ipaddresses a ON a.itemtype = 'NetworkName' AND a.items_id = n.id AND a.is_deleted = 0 WHERE p.itemtype = 'Computer' AND p.is_deleted = 0 AND a.version = 4 ORDER BY p.id") as $r) {
        if (preg_match('/^(127\.|169\.254\.|0\.)/', $r['ip'])) continue;
        $all[$r['id']][] = $r;
        // The office network wins over VPN and virtual adapters
        if (!isset($net[$r['id']]) || (str_starts_with($r['ip'], '192.168.88.') && !str_starts_with($net[$r['id']]['ip'], '192.168.88.'))) $net[$r['id']] = $r;
    }
    foreach ($list as &$c) {
        $k = $c['kind'] ?? '';
        $c['kind'] = preg_match('/server/i', (string) $c['os']) ? 'Server' : (preg_match('/laptop|notebook|portable|convertible|detachable|tablet/i', $k) ? 'Laptop' : 'Desktop');
        $c['ip'] = $net[$c['id']]['ip'] ?? ''; $c['mac'] = $net[$c['id']]['mac'] ?? '';
    }
    unset($c);
    try { here($list, $all); } catch (Throwable $x) { fwrite(STDERR, 'Network check left out: ' . $x->getMessage() . "\n"); }
    return $list;
}

/* A computer also counts as here when it used the internet through the Check Point in the last 15 minutes. That catches
   computers on a network this server can't knock on, such as a separate Wi-Fi. Matched by network card, or by address
   when the firewall's record has no card for it. */
function usedNet(array &$list): void {
    $since = time() - 900; $last = $GLOBALS['lastUse'] ?? []; if (!$last) return;
    foreach ($list as &$c) {
        if (!empty($c['here'])) continue;
        foreach ($GLOBALS['pcNet'][$c['id']] ?? [] as $r) {
            $t = max($r['mac'] ? ($last[strtolower($r['mac'])] ?? 0) : 0, $last['ip ' . $r['ip']] ?? 0);
            if ($t >= $since) { $c['here'] = true; break; }
        }
    }
}

/* Which computers are on the office network right now. Each address GLPI knows is knocked on once; a computer that is here answers
   the network's own "who has this address" question even when its firewall drops everything else, on whatever address it has now. A computer counts as here when
   one of its network cards answered in the last few seconds. Nothing is sent to the computers but that knock, and nothing is stored. */
function here(array &$list, array $all): void {
    $GLOBALS['pcNet'] = $all;
    // Every address of each office network GLPI has seen (x.y.z.1 to 254), not only the address GLPI last saw: DHCP can give a computer a new one
    $nets = [];
    foreach ($all as $rs) foreach ($rs as $r) if (inside($r['ip']) && preg_match('/^(\d+\.\d+\.\d+)\.\d+$/', $r['ip'], $m)) $nets[$m[1]] = ($nets[$m[1]] ?? 0) + 1;
    arsort($nets); $ips = [];
    foreach (array_slice(array_keys($nets), 0, 4) as $n) for ($i = 1; $i < 255; $i++) $ips["$n.$i"] = 1;
    foreach (array_keys($ips) as $ip) if ($f = @fsockopen("udp://$ip", 9, $n, $m, 0.05)) { @fwrite($f, 'x'); fclose($f); }
    if ($ips) sleep((int) (getenv('ZCL_WAIT') ?: 8)); // a remembered address is checked again only after about 5 seconds
    $ok = [];
    $t = getenv('ZCL_NEIGH') ? (string) @file_get_contents(getenv('ZCL_NEIGH')) : (string) shell_exec('ip -4 neigh show 2>/dev/null');
    foreach (explode("\n", $t) as $l) if (preg_match('/ lladdr (([0-9a-f]{2}:){5}[0-9a-f]{2}) .*\b(REACHABLE|PERMANENT)\b/i', $l, $m)) {
        $ok[strtolower($m[1])] = 1;
        if (preg_match('/^(\d+\.\d+\.\d+\.\d+) /', $l, $q)) $GLOBALS['neigh'][strtolower($m[1])] = $q[1]; // for the other machines on the map
    }
    foreach ($list as &$c) { $c['here'] = false; foreach ($all[$c['id']] ?? [] as $r) if ($r['mac'] && isset($ok[strtolower($r['mac'])])) $c['here'] = true; }
    $GLOBALS['hereChecked'] = true;
}

/* ---------- Internet usage ----------
   The firewall reports every finished connection in two halves: what the computer sent (with the computer's address) and what
   came back (with only the office's public address). Both halves carry the same start time and the same far end, which is how
   each download is given to the right computer. Only totals per machine and day are kept and sent: no sites, no far-end addresses. */
function inside(string $ip): bool { return (bool) preg_match('/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.)/', $ip); }

function macs(array $ips): array {
    static $known = []; $new = array_diff($ips, array_keys($known));
    foreach (lookUp($new) + array_fill_keys($new, '') as $ip => $m) $known[$ip] = $m;
    return array_filter(array_intersect_key($known, array_flip($ips)));
}
function lookUp(array $ips): array {
    foreach ($ips as $ip) if ($f = @fsockopen("udp://$ip", 9, $n, $m, 0.05)) { @fwrite($f, 'x'); fclose($f); } // makes this server look the address up
    if ($ips) usleep(900000);
    $out = [];
    foreach (@file(getenv('ZCL_ARP') ?: '/proc/net/arp', FILE_IGNORE_NEW_LINES) ?: [] as $l) { $c = preg_split('/\s+/', trim($l)); if (isset($c[3]) && preg_match('/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i', $c[3]) && $c[3] !== '00:00:00:00:00:00') $out[$c[0]] = strtolower($c[3]); }
    return array_intersect_key($out, array_flip($ips));
}

function countUsage(): void {
    $flows = getenv('ZCL_FLOWS') ?: FLOWS; $days = getenv('ZCL_DAYS') ?: DAYS;
    $lock = fopen("$days/lock", 'c'); if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) return;
    $st = json_decode((string) @file_get_contents("$days/counted.json"), true) ?: ['done' => '', 'wait' => []];
    foreach (glob("$flows/nfcapd.2*") ?: [] as $file) {
        $name = basename($file); if (strcmp($name, $st['done']) <= 0) continue;
        $out = []; $in = [];
        foreach ($st['wait'] as $r) $r['d'] ? $in[] = $r : $out[$r['k']][] = $r;
        $h = popen('nfdump -r ' . escapeshellarg($file) . " -q -N -o 'fmt:%ts|%te|%pr|%sa|%sp|%da|%dp|%byt' 2>/dev/null", 'r'); $n = 0;
        while (($l = fgets($h)) !== false) {
            $c = array_map('trim', explode('|', $l)); if (count($c) !== 8 || !ctype_digit($c[7]) || str_contains($c[3], ':')) continue; // IPv4 only
            [$ts, $te, $pr, $sa, $sp, $da, $dp, $by] = $c; $by = (int) $by; $n++;
            if (inside($sa) && inside($da)) continue; // office to office
            if (inside($sa)) $out["$pr|$da|$dp|$ts"][] = ['d' => 0, 'k' => "$pr|$da|$dp|$ts", 'ip' => $sa, 'b' => $by, 'e' => strtotime($te), 'n' => $n, 'new' => 1];
            elseif (inside($da)) $in[] = ['d' => 1, 'k' => '', 'ip' => $da, 'b' => $by, 'e' => 0, 'n' => $n];
            else $in[] = ['d' => 1, 'k' => "$pr|$sa|$sp|$ts", 'ip' => '', 'b' => $by, 'e' => strtotime($te), 'n' => $n];
        }
        if (pclose($h) !== 0) throw new RuntimeException("nfdump could not read $name"); // tried again next time, never skipped
        $sum = []; $lost = 0; $wait = [];
        foreach ($out as $rs) foreach ($rs as $r) if (!empty($r['new'])) { $sum[$r['ip']][1] = ($sum[$r['ip']][1] ?? 0) + $r['b']; $sum[$r['ip']][2] = max($sum[$r['ip']][2] ?? 0, $r['e']); }
        foreach ($in as $r) {
            $ip = $r['ip'];
            if ($ip === '') {
                // Same far end, same second. If several fit, the one that also ended closest and was reported closest wins
                $best = null; $q = $out[$r['k']] ?? [];
                foreach ($q as $i => $o) { $score = [!empty($o['used']) ? 1 : 0, abs($o['e'] - $r['e']), abs($o['n'] - $r['n'])]; if ($best === null || $score < $best[0]) $best = [$score, $i]; }
                if ($best !== null) { $ip = $q[$best[1]]['ip']; $out[$r['k']][$best[1]]['used'] = 1; }
                elseif (empty($r['old'])) { $r['old'] = 1; $wait[] = $r; continue; } // the other half may be in the next file
                else { $lost += $r['b']; continue; }
            }
            $sum[$ip][0] = ($sum[$ip][0] ?? 0) + $r['b']; $sum[$ip][2] = max($sum[$ip][2] ?? 0, $r['e']);
        }
        foreach ($out as $rs) foreach ($rs as $r) if (empty($r['used']) && !empty($r['new'])) { unset($r['new']); $r['n'] = 0; $wait[] = $r; }
        $df = "$days/" . substr($name, 7, 8) . '.json';
        $day = json_decode((string) @file_get_contents($df), true) ?: ['m' => [], 'lost' => 0];
        $mac = macs(array_keys($sum));
        foreach ($sum as $ip => $b) { $k = $mac[$ip] ?? "ip $ip"; $o = $day['m'][$k] ?? [0, 0, '']; $day['m'][$k] = [$o[0] + ($b[0] ?? 0), $o[1] + ($b[1] ?? 0), $ip, max($o[3] ?? 0, $b[2] ?? 0)]; } // the 4th value: when it last used the internet
        $day['lost'] += $lost;
        file_put_contents("$df.new", json_encode($day)); rename("$df.new", $df);
        $st = ['done' => $name, 'wait' => $wait];
        file_put_contents("$days/counted.new", json_encode($st)); rename("$days/counted.new", "$days/counted.json");
    }
    foreach (glob("$days/2*.json") ?: [] as $f) if (basename($f, '.json') < date('Ymd', time() - 100 * 86400)) unlink($f);
}

function usage(PDO $db, array $devices): array {
    countUsage();
    $days = getenv('ZCL_DAYS') ?: DAYS; $today = date('Ymd'); $week = date('Ymd', strtotime('monday this week')); $month = date('Ym01');
    $u = []; $per = []; $lost = 0;
    foreach (glob("$days/2*.json") ?: [] as $f) {
        $d = basename($f, '.json'); $j = json_decode((string) file_get_contents($f), true) ?: ['m' => [], 'lost' => 0]; $t = 0;
        if ($d === $today) foreach ($j['m'] as $k => $v) $GLOBALS['lastUse'][$k] = (int) ($v[3] ?? 0);
        foreach ($j['m'] as $k => [$dn, $up, $ip]) {
            $t += $dn + $up; if ($d < min($week, $month)) continue;
            $u[$k] ??= ['key' => $k, 'ip' => '', 'v' => [0, 0, 0, 0, 0, 0]]; $u[$k]['ip'] = $ip;
            foreach ([[$today, 0], [$week, 2], [$month, 4]] as [$from, $i]) if ($d >= $from) { $u[$k]['v'][$i] += $dn; $u[$k]['v'][$i + 1] += $up; }
        }
        $per[$d] = $t + $j['lost']; if ($d >= $month) $lost += $j['lost'];
    }
    // Names: the computer that owns the network card (GLPI), then LibreNMS devices by address
    $g = GLPI_DB . '.glpi_'; $by = [];
    try { foreach ($db->query("SELECT LOWER(p.mac) AS mac, c.id, c.name, c.contact FROM {$g}networkports p JOIN {$g}computers c ON c.id = p.items_id WHERE p.itemtype = 'Computer' AND p.is_deleted = 0 AND c.is_deleted = 0 AND c.is_template = 0 AND p.mac <> '' AND p.mac IS NOT NULL ORDER BY c.last_inventory_update") as $r) $by[$r['mac']] = $r; } catch (PDOException $x) {}
    $dev = []; foreach ($devices as $d) if ($d['ip']) $dev[$d['ip']] = $d['name'];
    foreach ($u as $k => &$r) { $c = $by[$k] ?? null; $r['pc'] = $c['id'] ?? 0; $r['name'] = $c['name'] ?? $dev[$r['ip']] ?? ''; $r['user'] = $c['contact'] ?? ''; }
    unset($r);
    usort($u, fn ($a, $b) => [$b['v'][4] + $b['v'][5] + $b['v'][2] + $b['v'][3]] <=> [$a['v'][4] + $a['v'][5] + $a['v'][2] + $a['v'][3]]);
    ksort($per);
    return ['list' => array_slice($u, 0, 400), 'days' => array_slice($per, -31, null, true), 'lost' => $lost];
}

/* ---------- Approved app removals ----------
   The Command Centre answers each push with the removals the admin approved. They are signed here and picked up by the computers. */
const JOBS = '/var/lib/zcl-apps', SIGN_KEY = '/etc/zcl-apps.pem';
function jobDir(): string { return getenv('ZCL_JOBS') ?: JOBS; }
// What the computers reported since the log was started. The last word per approval counts
function jobResults(): array {
    $out = [];
    foreach (@file(jobDir() . '/reports.log', FILE_IGNORE_NEW_LINES) ?: [] as $l)
        if (preg_match('~^\S+ /r/([0-9a-f-]{36})/(ok|manual|failed|protected)$~', $l, $m)) $out[$m[1]] = $m[2];
    return array_slice($out, -500, null, true);
}
function writeJobs(array $jobs, array $computers, array $updates): void {
    $names = []; foreach ($computers as $c) $names[$c['id']] = $c['name'];
    $t = "zcl-apps\t" . time();
    // An update or a block has a fourth field. Computers with the older script skip those lines
    foreach (array_merge(array_slice($jobs, 0, 1000), array_map(fn ($j) => ['up' => true] + $j, array_slice($updates, 0, 1000))) as $j) {
        $pc = $names[$j['pc'] ?? 0] ?? ''; $app = (string) ($j['app'] ?? '');
        if ($pc === '' || $app === '' || !preg_match('/^[0-9a-f-]{36}$/', $j['id'] ?? '') || preg_match('/[\t\r\n]/', $pc . $app)) continue;
        $t .= "\n{$j['id']}\t$pc\t$app" . (isset($j['up']) ? "\tupdate" : (($j['act'] ?? '') === 'block' ? "\tblock" : ''));
    }
    signed('list', $t);
}
function signed(string $name, string $t): void {
    if (!openssl_sign($t, $sig, (string) file_get_contents(getenv('ZCL_SIGN') ?: SIGN_KEY), OPENSSL_ALGO_SHA256)) throw new RuntimeException('could not sign the list');
    $f = jobDir() . "/$name"; file_put_contents("$f.new", base64_encode($sig) . "\n" . $t); chmod("$f.new", 0640); rename("$f.new", $f);
}

/* ---------- Windows updates ----------
   Each computer reports what it is missing about once a day (zcl-patch.ps1). The last report per computer and the last word per
   approval are kept in patches.json, and only new lines of the log are read each time. */
function patchReport(string $packed): ?array {
    $t = @gzinflate((string) base64_decode(strtr($packed, '-_', '+/')), 100000);
    if (!$t || !mb_check_encoding($t, 'UTF-8')) return null;
    $l = explode("\n", $t); $h = explode("\t", $l[0]);
    if (count($h) !== 8 || $h[0] !== 'v1' || !preg_match('/^[\w-]{1,63}$/', $h[1])) return null;
    $miss = [];
    foreach (array_slice($l, 1, 60) as $r) { $f = explode("\t", $r); if (count($f) === 5 && preg_match('/^KB\d{5,8}$/', $f[0]) && in_array($f[1], ['security', 'critical', 'other'], true)) $miss[] = [$f[0], $f[1], (int) $f[2], (int) $f[3], mb_substr($f[4], 0, 110)]; }
    return ['pc' => strtoupper($h[1]), 'os' => $h[3], 'build' => $h[4], 'last' => (int) $h[5], 'boot' => $h[6] === '1', 'err' => $h[7], 'miss' => $miss];
}
function patches(): array {
    $d = jobDir(); $log = "$d/patches.log"; $f = "$d/patches.json";
    $s = json_decode((string) @file_get_contents($f), true) ?: ['off' => 0, 'pcs' => [], 'res' => []];
    clearstatcache(); $size = (int) @filesize($log); if ($size < $s['off']) $s['off'] = 0; // the log was started afresh
    if ($size > $s['off'] && ($h = @fopen($log, 'r'))) {
        fseek($h, $s['off']);
        while (($l = fgets($h)) !== false) {
            if (!str_ends_with($l, "\n")) break; // half a line: next time
            $s['off'] += strlen($l);
            if (preg_match('~^(\S+) /u/([\w-]+)$~', trim($l), $m)) { if ($r = patchReport($m[2])) $s['pcs'][$r['pc']] = ['at' => (int) strtotime($m[1])] + $r; }
            elseif (preg_match('~^\S+ /p/([0-9a-f-]{36})/(ok|restart|failed|none)$~', trim($l), $m)) { unset($s['res'][$m[1]]); $s['res'][$m[1]] = $m[2]; }
        }
        fclose($h);
        $s['pcs'] = array_filter($s['pcs'], fn ($r) => $r['at'] > time() - 180 * 86400); $s['res'] = array_slice($s['res'], -2000, null, true);
        file_put_contents("$f.new", json_encode($s)); rename("$f.new", $f);
    }
    return ['pcs' => array_values($s['pcs']), 'res' => (object) $s['res']];
}
function writePatches(array $jobs, array $computers): void {
    $names = []; foreach ($computers as $c) $names[$c['id']] = $c['name'];
    $t = "zcl-patch\t" . time();
    foreach (array_slice($jobs, 0, 3000) as $j) {
        $pc = $names[$j['pc'] ?? 0] ?? '';
        if ($pc === '' || preg_match('/[\t\r\n]/', $pc) || !preg_match('/^KB\d{5,8}$/', $j['kb'] ?? '') || !preg_match('/^[0-9a-f-]{36}$/', $j['id'] ?? '')) continue;
        $t .= "\n{$j['id']}\t$pc\t{$j['kb']}";
    }
    signed('patches', $t);
}

// Lets the LibreNMS database user read (never change) the GLPI tables listed above
// Every installed application once, with the computers that have it. Windows updates are left out
function apps(PDO $db): array {
    $g = GLPI_DB . '.glpi_'; $db->exec('SET SESSION group_concat_max_len = 40000');
    return $db->query("SELECT MIN(s.name) AS name, MAX(m.name) AS maker, GROUP_CONCAT(DISTINCT i.items_id ORDER BY i.items_id) AS ids
        FROM {$g}items_softwareversions i JOIN {$g}softwareversions v ON v.id = i.softwareversions_id JOIN {$g}softwares s ON s.id = v.softwares_id
        JOIN {$g}computers c ON c.id = i.items_id AND c.is_deleted = 0 AND c.is_template = 0 LEFT JOIN {$g}manufacturers m ON m.id = s.manufacturers_id
        WHERE i.itemtype = 'Computer' AND i.is_deleted = 0 AND s.is_deleted = 0 AND TRIM(s.name) <> '' AND s.name NOT REGEXP 'KB[0-9]{6}' GROUP BY s.name ORDER BY s.name LIMIT 5000")->fetchAll();
}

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
    if (is_dir(FLOWS)) { @mkdir(DAYS, 0750); chown(DAYS, 'librenms'); chgrp(DAYS, 'librenms'); }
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
// Always work as the librenms user, also when started by hand with sudo, so the files stay readable for the 5-minute run
if (posix_geteuid() === 0 && !getenv('ZCL_API')) { passthru('runuser -u librenms -- php /opt/zcl/zcl-push.php', $rc); exit($rc); }
date_default_timezone_set(trim((string) @file_get_contents('/etc/timezone')) ?: 'Africa/Dar_es_Salaam');
$key = trim((string) @file_get_contents(getenv('ZCL_KEY') ?: KEY_FILE)) ?: stop('No connection key yet. Run it with --setup.');
$data = collect();
$remover = is_dir(jobDir()); if ($remover) $data += ['remover' => true, 'updater' => true, 'results' => (object) jobResults()];
if ($remover && is_file(jobDir() . '/patches.log')) try { $data['patches'] = patches(); } catch (Throwable $x) { fwrite(STDERR, 'Windows updates left out: ' . $x->getMessage() . "\n"); }
$r = send(['action' => 'push', 'key' => $key] + $data);
if (empty($r['ok'])) stop('Refused: ' . ($r['error'] ?? '?'));
if ($remover && isset($r['remove'], $data['computers'])) try { writeJobs($r['remove'], $data['computers'], $r['update'] ?? []); } catch (Throwable $x) { fwrite(STDERR, 'App removals left out: ' . $x->getMessage() . "\n"); }
if (isset($data['patches'], $data['computers'])) try { writePatches($r['patch'] ?? [], $data['computers']); } catch (Throwable $x) { fwrite(STDERR, 'Approved updates left out: ' . $x->getMessage() . "\n"); }
echo 'Sent ' . count($data['devices']) . ' devices and ' . count($data['alerts']) . ' alerts' . (isset($data['computers']) ? ', and ' . count($data['computers']) . ' computers (' . count(array_filter(array_column($data['computers'], 'here'))) . ' on the network now)' : '') . (isset($data['apps']) ? ', ' . count($data['apps']) . ' apps' : '') . (isset($data['usage']) ? '. Internet use of ' . count($data['usage']['list']) . ' machines' : '') . ".\n";
