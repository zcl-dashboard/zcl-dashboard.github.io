#!/bin/bash
# ZCL: lets staff sign in to the Command Centre with their Windows username and password, from the office network only.
#   First time:  sudo bash zcl-signin-setup.sh <domain controller address>
#   Also gives staff a page to change their Windows password (/password), with reminders by email.
#   Newer page:  the same line again. It keeps the key and certificates it already has.
# Undo:  sudo rm /etc/nginx/conf.d/zcl-signin.conf && sudo systemctl reload nginx
set -euo pipefail
SITE=${ZCL_SITE:-https://zcl-dashboard.github.io/command}; HOME_URL=${ZCL_HOME:-https://zcl-dashboard.github.io/command/}
API=${ZCL_API:-https://script.google.com/macros/s/AKfycbxeV9fLTBAJ9xSB8KZWYq-DB3zPGjwtvpvU5UoGFDiHfbP0gWQjLvYVNpGlu7RQIM4aow/exec}
stop(){ echo "STOPPED: $*"; exit 1; }
[ "$(id -u)" = 0 ] || stop "Run this with sudo."
DC=${1:-}; [[ $DC =~ ^[0-9]+(\.[0-9]+){3}$ ]] || stop "Give the domain controller's address."
IP=${ZCL_IP:-$(ip -4 route get "$DC" | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)}; [ -n "$IP" ] || stop "Could not find this server's own address."
FPM=$(ls -d /etc/php/*/fpm 2>/dev/null | sort -V | tail -1); V=$(basename "$(dirname "$FPM")"); [ -n "$FPM" ] || stop "PHP was not found."
command -v openssl >/dev/null && command -v nginx >/dev/null || stop "nginx or openssl is missing."
php -m | grep -qi '^ldap$' || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "php$V-ldap" >/dev/null
W=$(mktemp -d); trap 'rm -rf "$W"; stty echo 2>/dev/null || true' EXIT

# 1. The domain controller's own certificate: from now on only this one is trusted for passwords
timeout 10 openssl s_client -connect "$DC:636" </dev/null 2>/dev/null | openssl x509 -out "$W/dc.pem" 2>/dev/null || stop "The domain controller did not offer an encrypted connection."
DCH=$(openssl x509 -in "$W/dc.pem" -noout -subject -nameopt multiline | sed -n 's/ *commonName *= //p' | tr 'A-Z' 'a-z'); DOM=${DCH#*.}
[[ $DCH == *.*.* ]] || stop "The domain controller's certificate has no full name in it ($DCH)."
if [ -f /etc/zcl-dc.pem ] && ! cmp -s <(openssl x509 -in /etc/zcl-dc.pem -outform DER) <(openssl x509 -in "$W/dc.pem" -outform DER) && [ "${2:-}" != "--new-controller" ]; then stop "The domain controller's certificate has CHANGED. If you did not change it on purpose, tell Claude before going on."; fi
install -m 644 "$W/dc.pem" /etc/zcl-dc.pem
sed -i '/# zcl-signin$/d' /etc/hosts; echo "$DC $DCH # zcl-signin" >> /etc/hosts

# 2. A user of its own, so nothing else on this server can read its key
id zclsignin >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin zclsignin
install -d -m 755 /opt/zcl/signin; install -d -o zclsignin -g zclsignin -m 700 /var/lib/zcl-signin
curl -fsS "$SITE/zcl-signin.php" -o "$W/index.php"; php -l "$W/index.php" >/dev/null || stop "The page did not download properly."
install -m 644 "$W/index.php" /opt/zcl/signin/index.php

# 3. This server's certificate. The signing key is destroyed at once, and it could only ever vouch for this server and the domain
if [ ! -f /etc/zcl-signin.crt ] || ! openssl x509 -in /etc/zcl-signin.crt -noout -checkip "$IP" 2>/dev/null | grep -q "does match"; then
  openssl req -x509 -newkey rsa:3072 -nodes -days 1825 -subj "/O=ZCL/CN=ZCL office sign-in" -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign" \
    -addext "nameConstraints=critical,permitted;IP:$IP/255.255.255.255,permitted;DNS:$DOM" -keyout "$W/ca.key" -out "$W/ca.pem" 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -subj "/O=ZCL/CN=helpdesk.$DOM" -keyout "$W/s.key" -out "$W/s.csr" 2>/dev/null
  printf 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:%s,DNS:helpdesk.%s\n' "$IP" "$DOM" > "$W/ext"
  openssl x509 -req -in "$W/s.csr" -CA "$W/ca.pem" -CAkey "$W/ca.key" -CAcreateserial -days 1824 -extfile "$W/ext" -out "$W/s.crt" 2>/dev/null
  openssl verify -CAfile "$W/ca.pem" -verify_ip "$IP" "$W/s.crt" >/dev/null || stop "The certificate did not check out."
  shred -u "$W/ca.key"
  install -m 644 "$W/s.crt" /etc/zcl-signin.crt; install -m 600 "$W/s.key" /etc/zcl-signin.key; install -m 644 "$W/ca.pem" /opt/zcl/zcl-office.crt
fi

# 4a. The reading account for the password page. The domain controller script makes it and puts its password on the clipboard
secret(){ # question -> ANSWER, hidden, and anything pasted twice is thrown away
  ANSWER=; stty -echo 2>/dev/null || true; read -rp "$1" ANSWER </dev/tty || true; echo
  while read -rs -t 1 -n 1000 _ </dev/tty; do :; done || true; }
READER_PASS=$(php -r '$c=json_decode((string)@file_get_contents("/etc/zcl-signin.json"),true);echo $c["reader_pass"]??"";')
if [ -z "$READER_PASS" ] || [ "${2:-}" = "--new-reader" ]; then
  secret "1 of 2. Paste the password the domain controller put on your clipboard (starts with zcr-), then press Enter. It stays hidden: "; READER_PASS=$ANSWER
  [[ $READER_PASS =~ ^zcr-[0-9A-Za-z]{40}$ ]] || stop "That is not the full password. Copy it again and run the same line."
fi
# 4b. The key that lets this server open sign-ins. It is separate from the network key
KEY=$(php -r '$c=json_decode((string)@file_get_contents("/etc/zcl-signin.json"),true);echo $c["key"]??"";')
if [ -z "$KEY" ] || [ "${2:-}" = "--new-key" ]; then
  secret "2 of 2. Paste the sign-in key from the Command Centre (starts with zcs-), then press Enter. It stays hidden: "; KEY=$ANSWER
  [[ $KEY =~ ^zcs-[0-9a-f]{64}$ ]] || stop "That is not a full sign-in key. Copy it again and run the same line."
fi
export READER_PASS KEY DCH DOM IP API HOME_URL
php -r '[$h,$d]=[getenv("DCH"),getenv("DOM")];echo json_encode(["key"=>getenv("KEY"),"api"=>getenv("API"),"url"=>"https://".getenv("IP")."/","home"=>getenv("HOME_URL"),"dc_host"=>$h,"dc_cert"=>"/etc/zcl-dc.pem","netbios"=>strtoupper(explode(".",$d)[0]),"base"=>"DC=".str_replace(".",",DC=",$d),"reader"=>"zcl-reader","reader_pass"=>getenv("READER_PASS"),"pw_group"=>"ZCL Password 45 days","pw_days"=>45,"pw_min"=>10],JSON_UNESCAPED_SLASHES);' > "$W/conf"
chown root:zclsignin "$W/conf"; chmod 640 "$W/conf"; chgrp zclsignin "$W"; chmod 710 "$W"
R=$(runuser -u zclsignin -- env ZCL_SIGNIN_CONF="$W/conf" php /opt/zcl/signin/index.php --check-dc) || true
# Many domain controllers refuse an anonymous hello but the encrypted line still works; only a connection problem matters
[[ $R == "ok" || $R == *"credentials"* || $R == *"perations error"* || $R == *"trong"* ]] || stop "The encrypted line to the domain controller failed ($R)."
R=$(runuser -u zclsignin -- env ZCL_SIGNIN_CONF="$W/conf" php /opt/zcl/signin/index.php --check-reader) || stop "The reading account did not work (${R#no: }). Run the same line with --new-reader at the end."
R=$(runuser -u zclsignin -- env ZCL_SIGNIN_CONF="$W/conf" php /opt/zcl/signin/index.php --check-key) || stop "The Command Centre refused the key (${R#no: })"
install -o root -g zclsignin -m 640 "$W/conf" /etc/zcl-signin.json

# 5. The web page: office and VPN addresses only
cat > "$FPM/pool.d/zcl-signin.conf" <<P
[zcl-signin]
user = zclsignin
group = zclsignin
listen = /run/php/zcl-signin.sock
listen.owner = www-data
listen.group = www-data
pm = ondemand
pm.max_children = 8
php_admin_value[open_basedir] = /opt/zcl/signin:/etc/zcl-signin.json:/etc/zcl-dc.pem:/var/lib/zcl-signin
php_admin_flag[display_errors] = off
P
cat > /etc/nginx/conf.d/zcl-signin.conf <<N
limit_req_zone \$binary_remote_addr zone=zclsignin:1m rate=120r/m;
server {
  listen 443 ssl;
  server_name $IP helpdesk.$DOM;
  ssl_certificate /etc/zcl-signin.crt;
  ssl_certificate_key /etc/zcl-signin.key;
  ssl_protocols TLSv1.2 TLSv1.3;
  server_tokens off;
  client_max_body_size 8k;
  allow 10.0.0.0/8; allow 172.16.0.0/12; allow 192.168.0.0/16; allow 127.0.0.1; deny all;
  location = / { limit_req zone=zclsignin burst=40 nodelay; include fastcgi_params; fastcgi_param SCRIPT_FILENAME /opt/zcl/signin/index.php; fastcgi_pass unix:/run/php/zcl-signin.sock; }
  location = /password { limit_req zone=zclsignin burst=40 nodelay; include fastcgi_params; fastcgi_param SCRIPT_FILENAME /opt/zcl/signin/index.php; fastcgi_pass unix:/run/php/zcl-signin.sock; }
  location / { return 404; }
}
N
if ! nginx -t >"$W/n" 2>&1 || ! "php-fpm$V" -t >>"$W/n" 2>&1; then rm -f /etc/nginx/conf.d/zcl-signin.conf "$FPM/pool.d/zcl-signin.conf"; cat "$W/n"; stop "The web server did not accept the settings, so they were taken out again. LibreNMS and GLPI are not affected."; fi
if [ -d /run/systemd/system ]; then systemctl reload "php$V-fpm"; systemctl reload nginx; else ${ZCL_RELOAD:-true}; fi
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow 443/tcp >/dev/null; fi
sleep 2
S=$(curl -s -o /dev/null -w '%{http_code}' --cacert /opt/zcl/zcl-office.crt "https://$IP/" || true)
[ "$S" = 200 ] || stop "The page is not answering yet (code $S). LibreNMS and GLPI are not affected."
[ "$(curl -s -o /dev/null -w '%{http_code}' --cacert /opt/zcl/zcl-office.crt "https://$IP/password" || true)" = 200 ] || stop "The password page is not answering yet."
# Who is due is checked twice a day. Each person gets at most two reminders per password: 5 days before and the day before
printf '%s\n' '# ZCL: password reminders' '7 8,14 * * * zclsignin php /opt/zcl/signin/index.php --remind 2>&1 | logger -t zcl-passwords' > /etc/cron.d/zcl-passwords; chmod 644 /etc/cron.d/zcl-passwords
runuser -u zclsignin -- php /opt/zcl/signin/index.php --remind || true
echo; echo "Office certificate (not a secret). Copy everything between the lines:"; echo "-----------------"; echo "zco-$(openssl x509 -in /opt/zcl/zcl-office.crt -outform DER | base64 -w0)"; echo "-----------------"
echo "Check code: $(openssl x509 -in /opt/zcl/zcl-office.crt -outform DER | sha256sum | cut -c1-8 | tr a-f A-F)"
echo "READY. Sign-in page: https://$IP/   Password page: https://$IP/password"
