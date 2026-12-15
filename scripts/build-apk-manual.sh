#!/usr/bin/env bash
# Build manual do APK v2 do Access Core (sem Gradle).
#
# Rota: aapt2 compile/link -> javac -> d8 -> zipalign -> apksigner.
# O front embutido é o conteúdo de www/ no momento do build, empacotado
# como assets/www e servido em https://localhost/ pela MainActivity.
#
# Variáveis de ambiente:
#   ANDROID_SDK_ROOT  SDK (padrão: ~/workspace/android-sdk)
#   JAVA_HOME         JDK 17 (padrão: $ANDROID_SDK_ROOT/jdk, se existir)
#   OUT_APK           destino (padrão: /tmp/GuardiaoKomodo-AccessCore-v2.apk)
#   KEYSTORE_PATH     keystore de release (opcional)
#   KEYSTORE_PASS     senha do keystore (só via ambiente, nunca gravada)
#   KEY_ALIAS         alias da chave (obrigatório com KEYSTORE_PATH)
#   KEY_PASS          senha da chave, se diferente (padrão: KEYSTORE_PASS)
#
# Sem KEYSTORE_PATH, gera keystore DEBUG temporário (descartado ao fim):
# o APK instala para teste, mas NÃO serve para distribuição/atualização
# sobre uma instalação assinada com outra chave.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SDK="${ANDROID_SDK_ROOT:-$HOME/workspace/android-sdk}"
if [ -z "${JAVA_HOME:-}" ] && [ -x "$SDK/jdk/bin/javac" ]; then
  JAVA_HOME="$SDK/jdk"
fi
export JAVA_HOME="${JAVA_HOME:-}"
[ -n "$JAVA_HOME" ] && export PATH="$JAVA_HOME/bin:$PATH"
JAVAC="${JAVA_HOME:+$JAVA_HOME/bin/}javac"
KEYTOOL="${JAVA_HOME:+$JAVA_HOME/bin/}keytool"
BT="$SDK/build-tools/34.0.0"
ANDROID_JAR="$SDK/platforms/android-34/android.jar"
OUT_APK="${OUT_APK:-/tmp/GuardiaoKomodo-AccessCore-v2.apk}"
DEPS_DIR="$ROOT/android/.manual-deps"

for tool in "$BT/aapt2" "$BT/d8" "$BT/zipalign" "$BT/apksigner" "$ANDROID_JAR"; do
  [ -e "$tool" ] || { echo "ERRO: não encontrado: $tool" >&2; exit 1; }
done
[ -f "$ROOT/www/index.html" ] || { echo "ERRO: www/index.html ausente (front embutido)" >&2; exit 1; }

# Dependências AndroidX fixadas (versão + sha256), baixadas do Google Maven
# e cacheadas em android/.manual-deps (fora do APK, só classes.jar entra).
fetch_dep() {
  local file="$1" url="$2" sha="$3"
  mkdir -p "$DEPS_DIR"
  if [ ! -f "$DEPS_DIR/$file" ]; then
    echo "Baixando $file ..."
    curl -fL --retry 3 -o "$DEPS_DIR/$file.tmp" "$url"
    mv "$DEPS_DIR/$file.tmp" "$DEPS_DIR/$file"
  fi
  echo "$sha  $DEPS_DIR/$file" | sha256sum -c - >/dev/null \
    || { echo "ERRO: sha256 divergente em $file" >&2; exit 1; }
}
fetch_dep "webkit-1.9.0.aar" \
  "https://dl.google.com/dl/android/maven2/androidx/webkit/webkit/1.9.0/webkit-1.9.0.aar" \
  "27bc203135f05b984fc218d5a9c709f0949a19a488615f2349ebdcd9e6f722a2"
fetch_dep "core-1.12.0.aar" \
  "https://dl.google.com/dl/android/maven2/androidx/core/core/1.12.0/core-1.12.0.aar" \
  "42ffa7ca47d7ba8fe1d874c57ef9c7111bc41a2b0c0c21518a39e07d222ded8b"

WORK="$(mktemp -d /tmp/kac-apk-build.XXXXXX)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/assets/www" "$WORK/classes" "$WORK/dex" "$WORK/gen" "$WORK/deps"

echo "== Assets: www/ -> assets/www =="
cp -a "$ROOT/www/." "$WORK/assets/www/"

echo "== aapt2 compile/link =="
"$BT/aapt2" compile --dir "$ROOT/android/app/src/main/res" -o "$WORK/compiled.zip"
"$BT/aapt2" link \
  -o "$WORK/unsigned.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$ROOT/android/app/src/main/AndroidManifest.xml" \
  -A "$WORK/assets" \
  --java "$WORK/gen" \
  --min-sdk-version 24 \
  --target-sdk-version 34 \
  --version-code 2 \
  --version-name 2.0 \
  "$WORK/compiled.zip"

echo "== javac =="
(cd "$WORK/deps" && unzip -qo "$DEPS_DIR/webkit-1.9.0.aar" classes.jar \
  && mv classes.jar webkit-classes.jar \
  && unzip -qo "$DEPS_DIR/core-1.12.0.aar" classes.jar \
  && mv classes.jar core-classes.jar)
find "$ROOT/android/app/src/main/java" "$WORK/gen" -name '*.java' > "$WORK/sources.txt"
"$JAVAC" -encoding UTF-8 -source 8 -target 8 \
  -bootclasspath "$ANDROID_JAR" \
  -classpath "$WORK/deps/webkit-classes.jar:$WORK/deps/core-classes.jar" \
  -d "$WORK/classes" @"$WORK/sources.txt"

echo "== d8 =="
# shellcheck disable=SC2046
"$BT/d8" --release --min-api 24 --lib "$ANDROID_JAR" --output "$WORK/dex" \
  $(find "$WORK/classes" -name '*.class') \
  "$WORK/deps/webkit-classes.jar" "$WORK/deps/core-classes.jar"
(cd "$WORK/dex" && zip -q "$WORK/unsigned.apk" classes.dex)

echo "== zipalign =="
"$BT/zipalign" -f -p 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"

echo "== apksigner =="
if [ -n "${KEYSTORE_PATH:-}" ]; then
  : "${KEYSTORE_PASS:?KEYSTORE_PASS obrigatório com KEYSTORE_PATH}"
  : "${KEY_ALIAS:?KEY_ALIAS obrigatório com KEYSTORE_PATH}"
  KEY_PASS="${KEY_PASS:-$KEYSTORE_PASS}" "$BT/apksigner" sign \
    --ks "$KEYSTORE_PATH" \
    --ks-pass "env:KEYSTORE_PASS" \
    --key-pass "env:KEY_PASS" \
    --ks-key-alias "$KEY_ALIAS" \
    --out "$OUT_APK" "$WORK/aligned.apk"
else
  echo "AVISO: sem KEYSTORE_PATH — assinando com chave DEBUG temporária." >&2
  "$KEYTOOL" -genkeypair -keystore "$WORK/debug.keystore" \
    -storepass android -keypass android -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 3650 \
    -dname "CN=Android Debug,O=Guardiao Komodo,C=BR" >/dev/null 2>&1
  DEBUG_PASS=android "$BT/apksigner" sign \
    --ks "$WORK/debug.keystore" \
    --ks-pass "env:DEBUG_PASS" \
    --key-pass "env:DEBUG_PASS" \
    --ks-key-alias androiddebugkey \
    --out "$OUT_APK" "$WORK/aligned.apk"
fi

echo "== Verificação =="
"$BT/apksigner" verify --verbose --print-certs "$OUT_APK" | head -n 12
"$BT/aapt2" dump badging "$OUT_APK" | grep -E "^(package|sdkVersion|targetSdkVersion|application-label:|launchable-activity)" || true
"$BT/aapt2" dump permissions "$OUT_APK" || true
unzip -l "$OUT_APK" | grep -E "classes\.dex|assets/www/index\.html" || true
ls -lh "$OUT_APK"
sha256sum "$OUT_APK"
echo "OK: $OUT_APK"
