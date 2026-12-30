#!/bin/bash
# ZCL: lets this server hand the approved app removals and Windows updates to the office computers, and hear back from them. Safe to run again.
# It signs the list with a key that never leaves this server. The computers only accept a list with that signature.
# Undo:  sudo rm /etc/nginx/conf.d/zcl-apps.conf && sudo systemctl reload nginx
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
stop() { echo "$1"; exit 1; }
IP=${ZCL_IP:-$(ip -4 route get 192.168.88.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')}; PORT=8088; W=/var/lib/zcl-apps; SITE=${ZCL_SITE:-https://zcl-dashboard.github.io/command}
[ -f /etc/zcl-push.key ] || stop "The Command Centre connection is missing. Nothing was changed."
command -v nginx >/dev/null || stop "nginx is missing. Nothing was changed."
if [ ! -f /etc/zcl-apps.pem ]; then openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out /etc/zcl-apps.new 2>/dev/null; chown root:librenms /etc/zcl-apps.new; chmod 640 /etc/zcl-apps.new; mv /etc/zcl-apps.new /etc/zcl-apps.pem; fi
install -d -o librenms -g www-data -m 2750 "$W"
php -r '$d = openssl_pkey_get_details(openssl_pkey_get_private(file_get_contents("/etc/zcl-apps.pem")))["rsa"]; echo "<RSAKeyValue><Modulus>", base64_encode($d["n"]), "</Modulus><Exponent>", base64_encode($d["e"]), "</Exponent></RSAKeyValue>";' > "$W/key"
chown librenms:www-data "$W/key"; chmod 640 "$W/key"
touch "$W/reports.log"; chown www-data:librenms "$W/reports.log"; chmod 640 "$W/reports.log"
# The scripts for the domain controller, which can't reach the website itself. It checks their fingerprints
install -d -o librenms -g www-data -m 2750 "$W/files"
for f in zcl-apps-dc.ps1 zcl-apps.ps1 zcl-patch.ps1; do curl -fsS "$SITE/$f?$(date +%s)" -o "/tmp/$f" || stop "Could not download the update. Try again."; install -o librenms -g www-data -m 640 "/tmp/$f" "$W/files/$f"; rm -f "/tmp/$f"; done
touch "$W/patches.log"; chown www-data:librenms "$W/patches.log"; chmod 640 "$W/patches.log"
# The computers' update reports are read every 5 minutes, so an old log is only waste: started afresh every week
printf '%s/patches.log {\n  su root root\n  weekly\n  rotate 1\n  copytruncate\n  missingok\n  notifempty\n}\n' "$W" > /etc/logrotate.d/zcl-patches
cat > /etc/nginx/conf.d/zcl-apps.conf <<N
# ZCL app removals and Windows updates: the signed lists, the key to check it with, and what each computer reports back
log_format zclapps '\$time_iso8601 \$uri';
server {
  listen $PORT;
  server_name _;
  server_tokens off;
  access_log off;
  large_client_header_buffers 4 32k;
  allow 192.168.88.0/24; allow 127.0.0.1; deny all;
  location = /list { alias $W/list; default_type application/octet-stream; }
  location = /key { alias $W/key; default_type application/octet-stream; }
  location ~ "^/r/[0-9a-f-]{36}/(ok|manual|failed|protected)\$" { access_log $W/reports.log zclapps; return 204; }
  location ~ "^/(zcl-apps-dc|zcl-apps|zcl-patch)\.ps1\$" { root $W/files; default_type application/octet-stream; }
  location = /patches { alias $W/patches; default_type application/octet-stream; }
  location ~ "^/u/[A-Za-z0-9_-]+\$" { access_log $W/patches.log zclapps; return 204; }
  location ~ "^/p/[0-9a-f-]{36}/(ok|restart|failed|none)\$" { access_log $W/patches.log zclapps; return 204; }
  location / { return 404; }
}
N
if ! nginx -t >/tmp/zcl-n 2>&1; then rm -f /etc/nginx/conf.d/zcl-apps.conf; cat /tmp/zcl-n; stop "The web server did not accept the settings, so they were taken out again. LibreNMS and GLPI are not affected."; fi
curl -fsSo /tmp/zcl-push.php "$SITE/zcl-push.php?$(date +%s)" || stop "Could not download the update. Try again."
if [ -d /run/systemd/system ]; then systemctl reload nginx; else nginx -s reload 2>/dev/null || nginx; fi
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow from 192.168.88.0/24 to any port $PORT proto tcp >/dev/null; fi
php /tmp/zcl-push.php --update
[ -s "$W/list" ] && [ -s "$W/patches" ] || stop "NOT READY. The lists were not made. Send this to Claude."
sleep 1; curl -fsS "http://$IP:$PORT/key" | cmp -s - "$W/key" || stop "NOT READY. The computers cannot read the list yet. Send this to Claude."
echo; echo "READY. Check code: $(sha256sum "$W/key" | cut -c1-8 | tr a-f A-F)"
