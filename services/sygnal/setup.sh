#!/usr/bin/env bash
# Push-шлюз Sygnal для уведомлений JsMessenger на Android (через Firebase Cloud Messaging).
#   sudo bash /opt/jsmessenger/services/sygnal/setup.sh /root/firebase-sa.json
# Аргумент — ключ сервисного аккаунта Firebase (Project settings → Service accounts → Generate new private key).
# Matrix-серверы пользователей шлют сюда только идентификаторы событий (формат event_id_only):
# текст сообщений через шлюз и Google не проходит.
set -euo pipefail
SA="${1:-/etc/sygnal/firebase-sa.json}"
[ -f "${SA}" ] || { echo "Нет ключа ${SA}. Укажите путь к ключу сервисного аккаунта Firebase (.json)"; exit 1; }
DIR=/opt/sygnal
CONF=/etc/sygnal
TAG=v0.17.0
APP_ID=io.github.jedysan.jsmessenger.android
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

PROJECT=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['project_id'])" "${SA}")
[ -n "${PROJECT}" ] || { echo "В ключе нет project_id — это точно ключ сервисного аккаунта?"; exit 1; }

apt-get install -y -qq python3-venv git >/dev/null
# Sygnal 0.17 с Twisted 26.x зависает на запросах к FCM, а Twisted 24.x не запускается на Python 3.14
# (системный в Ubuntu 26.04). Ставим отдельный Python 3.12 через uv и версии, с которыми Sygnal
# проверяют его авторы (poetry.lock v0.17.0). Системный Python не трогаем.
[ -x "${DIR}/tools/bin/uv" ] || { python3 -m venv "${DIR}/tools" && "${DIR}/tools/bin/pip" install -q uv; }
UV="${DIR}/tools/bin/uv"
export UV_PYTHON_INSTALL_DIR="${DIR}/python" UV_CACHE_DIR="${DIR}/.uv-cache"
"${UV}" python install -q 3.12
if [ ! -x "${DIR}/venv/bin/python" ] || ! "${DIR}/venv/bin/python" -c 'import sys; sys.exit(sys.version_info[:2] != (3, 12))'; then
  rm -rf "${DIR}/venv"
  "${UV}" venv -q --python 3.12 "${DIR}/venv"
fi
"${UV}" pip install -q --python "${DIR}/venv/bin/python" "git+https://github.com/element-hq/sygnal@${TAG}" "twisted==24.7.0"
chmod -R a+rX "${DIR}/python" "${DIR}/venv"

mkdir -p "${CONF}"
# повторный запуск можно с уже установленным ключом: setup.sh /etc/sygnal/firebase-sa.json
[ "$(realpath "${SA}")" = "$(realpath -m "${CONF}/firebase-sa.json")" ] || install -m 640 "${SA}" "${CONF}/firebase-sa.json"
cat > "${CONF}/sygnal.yaml" <<YAML
log:
  setup:
    version: 1
    root: {level: WARNING, handlers: [console]}
    handlers: {console: {class: logging.StreamHandler, formatter: plain}}
    formatters: {plain: {format: "%(levelname)s %(name)s %(message)s"}}
  access: {x_forwarded_for: true}
http:
  bind_addresses: ['127.0.0.1']
  port: 5000
apps:
  ${APP_ID}:
    type: gcm
    api_version: v1
    project_id: ${PROJECT}
    service_account_file: ${CONF}/firebase-sa.json
YAML

cat > /etc/systemd/system/sygnal.service <<UNIT
[Unit]
Description=Sygnal — push-шлюз Matrix для JsMessenger
After=network-online.target
Wants=network-online.target

[Service]
Environment=SYGNAL_CONF=${CONF}/sygnal.yaml
ExecStart=${DIR}/venv/bin/python -m sygnal.sygnal
User=sygnal
Group=sygnal
Restart=on-failure
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
UNIT
getent group sygnal >/dev/null || groupadd --system sygnal
id -u sygnal >/dev/null 2>&1 || useradd --system --gid sygnal --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin sygnal
chgrp sygnal "${CONF}" "${CONF}/firebase-sa.json" "${CONF}/sygnal.yaml"
chmod 750 "${CONF}"
systemctl daemon-reload
systemctl reset-failed sygnal 2>/dev/null || true
systemctl enable --now sygnal
systemctl restart sygnal

# nginx: /_matrix/push/ — на шлюз (в тот же сайт, что и jsmessenger.ru)
NGX=/etc/nginx/sites-available/jsmessenger
if [ -f "${NGX}" ] && ! grep -q "_matrix/push" "${NGX}"; then
  python3 - "${NGX}" <<'PY'
import sys, re
p = sys.argv[1]; s = open(p).read()
block = """    location /_matrix/push/ {
        proxy_pass http://127.0.0.1:5000;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Host $host;
    }
"""
# в каждый server, где обслуживается сайт (и на 443, и на 80 до редиректа certbot)
s = re.sub(r"(    location (?:\^~ )?/admin)", lambda m: block + m.group(1), s)
open(p, "w").write(s)
PY
  nginx -t && systemctl reload nginx
fi
sleep 2
echo
systemctl is-active sygnal
curl -s -o /dev/null -w "шлюз отвечает: %{http_code} (400 — это нормально: пустой запрос)\n" -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:5000/_matrix/push/v1/notify
echo "Адрес для приложения: https://jsmessenger.ru/_matrix/push/v1/notify"
