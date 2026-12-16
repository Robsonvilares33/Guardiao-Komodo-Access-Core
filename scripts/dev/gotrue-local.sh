#!/usr/bin/env bash
# Ambiente LOCAL de Supabase Auth (GoTrue) + Mailpit para validar a Fase C sem tocar produção. Linux x86_64.
# Uso: scripts/dev/gotrue-local.sh setup | check | start | stop (setup requer sudo para instalar PostgreSQL via apt).
# Nenhum segredo é gravado no repositório: senha do banco e JWT secret são gerados localmente em $DIR (chmod 600).
set -euo pipefail

SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
DIR=${GOTRUE_DIR:-"$HOME/.kac-gotrue"}
case "$DIR" in
  /*) ;;
  *) DIR="$PWD/$DIR" ;;
esac

# A versão só pode ser uma entrada conhecida do mapa abaixo. Nunca a use diretamente
# como parte de URL/caminho antes desta allowlist.
V=${GOTRUE_VERSION:-v2.197.0}
case "$V" in
  v2.197.0)
    AUTH_ARCHIVE_SHA256=b5c2991d1df760c9b099c1c2395a94bd1c2f83ed58901934921997179dc9f7ea
    AUTH_BINARY_SHA256=c66b5efc816ccf3e13c24022bdefd5c6a9bea1fd1a1aeb9c586e1279c75a6306
    AUTH_MIGRATIONS_SHA256=475ceb4b6b25869df0ca1540fcdc7284dfcd21ccf31a83b8644219d3f445b53b
    ;;
  *)
    printf 'Versão GoTrue sem pin/digest conhecido: %s\n' "$V" >&2
    exit 2
    ;;
esac

MAILPIT_VERSION=v1.35.1
MAILPIT_ARCHIVE_SHA256=f4c0d62fcb32faa9747037990dc7667a255224055c9ed482511448fd85e94e20
MAILPIT_BINARY_SHA256=813ed9f6a54b1e4db9fbfd43a3c2aea7275d8944780027cfa450512e687e35bc
AUTH_INSTALL="$DIR/auth-$V-$AUTH_ARCHIVE_SHA256"
MAILPIT_INSTALL="$DIR/mailpit-$MAILPIT_VERSION-$MAILPIT_ARCHIVE_SHA256"
AUTH_BIN="$AUTH_INSTALL/auth"
MAILPIT_BIN="$MAILPIT_INSTALL/mailpit"

fail() { printf '%s\n' "$*" >&2; exit 1; }
path_exists() { [[ -e "$1" || -L "$1" ]]; }

verify_file_sha256() {
  local file=$1 expected=$2 label=$3 recovery=${4:-} actual
  [[ -f "$file" && ! -L "$file" && -x "$file" ]] || fail "$label ausente ou não executável: $file${recovery:+. $recovery}"
  actual="$(sha256sum -- "$file" | awk '{print $1}')"
  [[ "$actual" == "$expected" ]] || fail "$label não corresponde ao SHA-256 pinado: $file${recovery:+. $recovery}"
}

verify_auth_install() {
  local sql_count tree_sha
  [[ -d "$AUTH_INSTALL" && ! -L "$AUTH_INSTALL" ]] || fail "Instalação GoTrue pinada ausente/inválida: $AUTH_INSTALL. Inspecione e remova apenas esse cache local inválido antes de tentar setup novamente."
  verify_file_sha256 "$AUTH_BIN" "$AUTH_BINARY_SHA256" "Binário GoTrue" "Inspecione e remova apenas esse cache local inválido antes de tentar setup novamente"
  [[ -d "$AUTH_INSTALL/migrations" && ! -L "$AUTH_INSTALL/migrations" ]] || fail "Diretório de migrações GoTrue ausente/inválido: $AUTH_INSTALL/migrations"
  sql_count="$(find "$AUTH_INSTALL/migrations" -type f -name '*.sql' | wc -l | tr -d '[:space:]')"
  [[ "$sql_count" == 75 ]] || fail "Quantidade inesperada de migrações GoTrue ($sql_count; esperado 75)"
  tree_sha="$(cd "$AUTH_INSTALL" && find migrations -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum | sha256sum | awk '{print $1}')"
  [[ "$tree_sha" == "$AUTH_MIGRATIONS_SHA256" ]] || fail "Migrações GoTrue não correspondem ao SHA-256 pinado: $AUTH_INSTALL/migrations"
}

verify_mailpit_install() {
  [[ -d "$MAILPIT_INSTALL" && ! -L "$MAILPIT_INSTALL" ]] || fail "Instalação Mailpit pinada ausente/inválida: $MAILPIT_INSTALL. Inspecione e remova apenas esse cache local inválido antes de tentar setup novamente."
  verify_file_sha256 "$MAILPIT_BIN" "$MAILPIT_BINARY_SHA256" "Binário Mailpit" "Inspecione e remova apenas esse cache local inválido antes de tentar setup novamente"
}

verify_installations() {
  verify_auth_install
  verify_mailpit_install
}

verify_archive_sha256() {
  local archive=$1 expected=$2 label=$3 actual
  actual="$(sha256sum -- "$archive" | awk '{print $1}')"
  [[ "$actual" == "$expected" ]] || fail "$label: SHA-256 do download não confere; arquivo temporário será descartado"
}

verify_tar_paths() {
  local archive=$1 format=$2 listing=$3 verbose member mode
  verbose="$listing.verbose"
  case "$format" in
    xz)
      tar -tJf "$archive" > "$listing"
      tar -tvJf "$archive" > "$verbose"
      ;;
    gz)
      tar -tzf "$archive" > "$listing"
      tar -tvzf "$archive" > "$verbose"
      ;;
    *) fail "Formato de arquivo interno inesperado" ;;
  esac
  if grep -Eq '(^/|(^|/)\.\.(/|$))' "$listing"; then
    fail "Arquivo compactado contém caminho absoluto ou traversal: $archive"
  fi
  # Nomes seguros não bastam: uma symlink/hardlink pode redirecionar a extração
  # para fora do staging. Permitir somente arquivos regulares e diretórios.
  while IFS= read -r member; do
    mode="${member:0:10}"
    case "${mode:0:1}" in
      -|d) ;;
      *) fail "Tipo de membro tar não permitido (${mode:0:1}): $archive" ;;
    esac
    if [[ "${mode:3:1}" == [sS] || "${mode:6:1}" == [sS] || "${mode:9:1}" == [tT] ]]; then
      fail "Bits especiais setuid/setgid/sticky não permitidos no tar: $archive"
    fi
  done < "$verbose"
  rm -f -- "$verbose"
}

# Chamado apenas sob flock. Diretórios de destino são versionados pelo par versão+digest;
# um cache existente é verificado, nunca extraído por cima. O staging fica no mesmo FS.
install_auth() (
  set -euo pipefail
  if path_exists "$AUTH_INSTALL"; then verify_auth_install; return 0; fi
  local stage payload archive listing
  stage="$(mktemp -d "$DIR/.auth-stage.XXXXXX")"
  trap 'rm -rf -- "$stage"' EXIT
  payload="$stage/payload"
  archive="$stage/auth.tar.xz"
  listing="$stage/archive.list"
  mkdir "$payload"
  curl --fail --location --silent --show-error --retry 3 --output "$archive" \
    "https://github.com/supabase/auth/releases/download/$V/auth-$V-amd64.tar.xz"
  verify_archive_sha256 "$archive" "$AUTH_ARCHIVE_SHA256" "GoTrue $V"
  verify_tar_paths "$archive" xz "$listing"
  tar -xJf "$archive" -C "$payload"
  [[ -f "$payload/auth" && ! -L "$payload/auth" && -x "$payload/auth" ]] || fail "O asset GoTrue não contém um binário auth executável"
  [[ -d "$payload/migrations" && ! -L "$payload/migrations" ]] || fail "O asset GoTrue não contém migrations/"
  verify_file_sha256 "$payload/auth" "$AUTH_BINARY_SHA256" "Binário GoTrue extraído"
  local sql_count tree_sha
  sql_count="$(find "$payload/migrations" -type f -name '*.sql' | wc -l | tr -d '[:space:]')"
  [[ "$sql_count" == 75 ]] || fail "O asset GoTrue contém $sql_count migrações SQL; esperado 75"
  tree_sha="$(cd "$payload" && find migrations -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum | sha256sum | awk '{print $1}')"
  [[ "$tree_sha" == "$AUTH_MIGRATIONS_SHA256" ]] || fail "Migrações extraídas não correspondem ao SHA-256 pinado"
  if path_exists "$AUTH_INSTALL"; then verify_auth_install; return 0; fi
  mv -Tn -- "$payload" "$AUTH_INSTALL"
  if path_exists "$payload" && ! path_exists "$AUTH_INSTALL"; then
    fail "Não foi possível publicar a instalação GoTrue em $AUTH_INSTALL"
  fi
  # Se outro escritor publicou primeiro, valide-o; não aninhe nem sobrescreva staging.
  verify_auth_install
)

install_mailpit() (
  set -euo pipefail
  if path_exists "$MAILPIT_INSTALL"; then verify_mailpit_install; return 0; fi
  local stage payload archive listing
  stage="$(mktemp -d "$DIR/.mailpit-stage.XXXXXX")"
  trap 'rm -rf -- "$stage"' EXIT
  payload="$stage/payload"
  archive="$stage/mailpit.tar.gz"
  listing="$stage/archive.list"
  mkdir "$payload"
  curl --fail --location --silent --show-error --retry 3 --output "$archive" \
    "https://github.com/axllent/mailpit/releases/download/$MAILPIT_VERSION/mailpit-linux-amd64.tar.gz"
  verify_archive_sha256 "$archive" "$MAILPIT_ARCHIVE_SHA256" "Mailpit $MAILPIT_VERSION"
  verify_tar_paths "$archive" gz "$listing"
  tar -xzf "$archive" -C "$payload"
  [[ -f "$payload/mailpit" && ! -L "$payload/mailpit" && -x "$payload/mailpit" ]] || fail "O asset Mailpit não contém um binário mailpit executável"
  verify_file_sha256 "$payload/mailpit" "$MAILPIT_BINARY_SHA256" "Binário Mailpit extraído"
  if path_exists "$MAILPIT_INSTALL"; then verify_mailpit_install; return 0; fi
  mv -Tn -- "$payload" "$MAILPIT_INSTALL"
  if path_exists "$payload" && ! path_exists "$MAILPIT_INSTALL"; then
    fail "Não foi possível publicar a instalação Mailpit em $MAILPIT_INSTALL"
  fi
  # Se outro escritor publicou primeiro, valide-o; não aninhe nem sobrescreva staging.
  verify_mailpit_install
)

setup() {
  local tool old_umask
  for tool in curl sha256sum tar awk grep find sort xargs flock mktemp mv openssl; do
    command -v "$tool" >/dev/null 2>&1 || fail "Dependência local ausente: $tool"
  done
  (umask 077; mkdir -p "$DIR")
  old_umask="$(umask)"
  umask 077
  exec 9>"$DIR/.setup.lock"
  umask "$old_umask"
  flock -w 120 9 || fail "Timeout aguardando lock de setup em $DIR/.setup.lock"

  # Baixa/verifica antes de qualquer instalação ou alteração do PostgreSQL do sistema.
  install_auth
  install_mailpit
  [[ -x "$AUTH_BIN" && -x "$MAILPIT_BIN" ]] || fail "Instalação local incompleta"

  [[ -f "$DIR/.dbpw" ]] || (umask 077; openssl rand -hex 16 > "$DIR/.dbpw")
  [[ -f "$DIR/.jwt" ]] || (umask 077; openssl rand -hex 32 > "$DIR/.jwt")
  chmod 600 "$DIR/.dbpw" "$DIR/.jwt"
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql >/dev/null
  sudo service postgresql start >/dev/null
  sudo -u postgres psql -qc "do \$\$begin if not exists(select from pg_roles where rolname='supabase_auth_admin') then create role supabase_auth_admin login createrole; end if; end\$\$;"
  sudo -u postgres psql -qc "alter role supabase_auth_admin password '$(cat "$DIR/.dbpw")'"
  sudo -u postgres psql -qc "create database authtest owner supabase_auth_admin" 2>/dev/null || true
  sudo -u postgres psql -d authtest -qc "create schema if not exists auth authorization supabase_auth_admin; alter role supabase_auth_admin set search_path=auth;"
  "$SELF" env migrate
}

run_auth() {
  verify_auth_install
  [[ -f "$DIR/.dbpw" && -f "$DIR/.jwt" ]] || fail "Segredos locais ausentes; execute setup primeiro"
  export GOTRUE_DB_DRIVER=postgres DATABASE_URL="postgres://supabase_auth_admin:$(cat "$DIR/.dbpw")@127.0.0.1:5432/authtest?sslmode=disable"
  export GOTRUE_SITE_URL=http://localhost:3000 API_EXTERNAL_URL=http://127.0.0.1:9999 GOTRUE_API_HOST=127.0.0.1 PORT=9999 GOTRUE_DB_MIGRATIONS_PATH="$AUTH_INSTALL/migrations"
  export GOTRUE_JWT_SECRET="$(cat "$DIR/.jwt")" GOTRUE_JWT_EXP=3600 GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_JWT_AUD=authenticated
  export GOTRUE_DISABLE_SIGNUP=false GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_MAILER_AUTOCONFIRM=false
  export GOTRUE_SMTP_HOST=127.0.0.1 GOTRUE_SMTP_PORT=1025 GOTRUE_SMTP_USER=x GOTRUE_SMTP_PASS=x GOTRUE_SMTP_ADMIN_EMAIL=noreply@komodo.test GOTRUE_SMTP_SENDER_NAME=Komodo GOTRUE_RATE_LIMIT_EMAIL_SENT=1000 GOTRUE_SMTP_MAX_FREQUENCY=1s
  exec "$AUTH_BIN" "${2:-serve}"
}

wait_for_health() {
  local gotrue_pid=$1 mailpit_pid=$2 deadline=$((SECONDS + 30))
  while (( SECONDS < deadline )); do
    if ! kill -0 "$mailpit_pid" 2>/dev/null; then
      printf '%s\n' "Mailpit encerrou antes de ficar pronto; consulte $DIR/mailpit.log" >&2
      kill "$gotrue_pid" 2>/dev/null || true
      return 1
    fi
    if ! kill -0 "$gotrue_pid" 2>/dev/null; then
      printf '%s\n' "GoTrue encerrou antes de ficar saudável; consulte $DIR/gotrue.log" >&2
      kill "$mailpit_pid" 2>/dev/null || true
      return 1
    fi
    if curl --fail --silent --show-error --max-time 2 http://127.0.0.1:9999/health >/dev/null 2>&1 \
      && curl --fail --silent --show-error --max-time 2 http://127.0.0.1:8025/readyz >/dev/null 2>&1; then
      printf '%s\n' 'GoTrue e Mailpit prontos em 127.0.0.1.'
      return 0
    fi
    sleep 1
  done
  printf '%s\n' "Timeout aguardando GoTrue e Mailpit prontos (30 s); consulte $DIR/gotrue.log e $DIR/mailpit.log" >&2
  kill "$gotrue_pid" "$mailpit_pid" 2>/dev/null || true
  return 1
}

case "${1:-start}" in
  setup)
    setup
    ;;
  check)
    verify_installations
    printf 'GoTrue %s e Mailpit %s: cache validado.\n' "$V" "$MAILPIT_VERSION"
    ;;
  env)
    run_auth "$@"
    ;;
  start)
    verify_installations
    sudo service postgresql start >/dev/null
    old_umask="$(umask)"
    umask 077
    nohup "$MAILPIT_BIN" --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025 --smtp-auth-accept-any --smtp-auth-allow-insecure > "$DIR/mailpit.log" 2>&1 &
    mailpit_pid=$!
    nohup "$SELF" env serve > "$DIR/gotrue.log" 2>&1 &
    gotrue_pid=$!
    umask "$old_umask"
    trap 'kill "$gotrue_pid" "$mailpit_pid" 2>/dev/null || true; exit 130' INT
    trap 'kill "$gotrue_pid" "$mailpit_pid" 2>/dev/null || true; exit 143' TERM
    wait_for_health "$gotrue_pid" "$mailpit_pid"
    trap - INT TERM
    ;;
  stop)
    pkill -f "$AUTH_BIN serve" || true
    pkill -f "$MAILPIT_BIN" || true
    sudo service postgresql stop >/dev/null || true
    printf 'parado\n'
    ;;
  *)
    fail "Uso: $0 {setup|check|start|stop}"
    ;;
esac#!/usr/bin/env bash
# Ambiente LOCAL de Supabase Auth (GoTrue) + Mailpit para validar a Fase C sem tocar produção. Linux x86_64.
# Uso: scripts/dev/gotrue-local.sh setup | start | stop     (requer sudo para instalar o Postgres via apt)
# Nenhum segredo é gravado no repositório: senha do banco e JWT secret são gerados localmente em $DIR (chmod 600).
set -euo pipefail
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
DIR=${GOTRUE_DIR:-$HOME/.kac-gotrue}; V=${GOTRUE_VERSION:-v2.197.0}; mkdir -p "$DIR"; cd "$DIR"
case "${1:-start}" in
setup)
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql >/dev/null; sudo service postgresql start >/dev/null
  [ -x auth ] || curl -fsSL "https://github.com/supabase/auth/releases/download/$V/auth-$V-amd64.tar.xz" | tar xJ
  [ -x mailpit ] || curl -fsSL https://github.com/axllent/mailpit/releases/latest/download/mailpit-linux-amd64.tar.gz | tar xz mailpit
  [ -f .dbpw ] || (umask 077; openssl rand -hex 16 > .dbpw); [ -f .jwt ] || (umask 077; openssl rand -hex 32 > .jwt)
  sudo -u postgres psql -qc "do \$\$begin if not exists(select from pg_roles where rolname='supabase_auth_admin') then create role supabase_auth_admin login createrole; end if; end\$\$;"
  sudo -u postgres psql -qc "alter role supabase_auth_admin password '$(cat .dbpw)'"   # senha local descartável
  sudo -u postgres psql -qc "create database authtest owner supabase_auth_admin" 2>/dev/null || true
  sudo -u postgres psql -d authtest -qc "create schema if not exists auth authorization supabase_auth_admin; alter role supabase_auth_admin set search_path=auth;"
  "$SELF" env migrate ;;
env)
  export GOTRUE_DB_DRIVER=postgres DATABASE_URL="postgres://supabase_auth_admin:$(cat .dbpw)@127.0.0.1:5432/authtest?sslmode=disable"
  export GOTRUE_SITE_URL=http://localhost:3000 API_EXTERNAL_URL=http://127.0.0.1:9999 GOTRUE_API_HOST=127.0.0.1 PORT=9999 GOTRUE_DB_MIGRATIONS_PATH="$DIR/migrations"
  export GOTRUE_JWT_SECRET="$(cat .jwt)" GOTRUE_JWT_EXP=3600 GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_JWT_AUD=authenticated
  export GOTRUE_DISABLE_SIGNUP=false GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_MAILER_AUTOCONFIRM=false
  export GOTRUE_SMTP_HOST=127.0.0.1 GOTRUE_SMTP_PORT=1025 GOTRUE_SMTP_USER=x GOTRUE_SMTP_PASS=x GOTRUE_SMTP_ADMIN_EMAIL=noreply@komodo.test GOTRUE_SMTP_SENDER_NAME=Komodo GOTRUE_RATE_LIMIT_EMAIL_SENT=1000 GOTRUE_SMTP_MAX_FREQUENCY=1s
  exec ./auth "${2:-serve}" ;;
start)
  sudo service postgresql start >/dev/null
  nohup ./mailpit --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025 --smtp-auth-accept-any --smtp-auth-allow-insecure > mailpit.log 2>&1 &
  nohup "$SELF" env serve > gotrue.log 2>&1 & sleep 5; curl -fsS http://127.0.0.1:9999/health >/dev/null && echo "GoTrue: http://127.0.0.1:9999  Mailpit: http://127.0.0.1:8025" ;;
stop) pkill -f "$DIR/auth serve" || true; pkill -f "$DIR/mailpit" || pkill -x mailpit || true; sudo service postgresql stop >/dev/null || true; echo parado ;;
esac
