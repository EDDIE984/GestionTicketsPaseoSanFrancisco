#!/bin/sh
set -eu

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BUILD_DIR="$ROOT_DIR/.installer-build/windows-zip"
STAGE_DIR="$BUILD_DIR/PaseoTicketPrinter"
OUTPUT_DIR="$ROOT_DIR/public/installers"
OUTPUT_FILE="$OUTPUT_DIR/paseo-ticket-printer-windows.zip"

if [ ! -f "$ROOT_DIR/printer-connector/contingencia-clave-publica.pem" ]; then
  echo "Falta printer-connector/contingencia-clave-publica.pem. Ejecuta: npm run contingencia:claves"
  exit 1
fi

# Aplicativo de contingencia sin internet (se sirve desde el conector).
(cd "$ROOT_DIR" && npm run build:contingencia)

rm -rf "$BUILD_DIR"
mkdir -p "$STAGE_DIR" "$OUTPUT_DIR"

cp -R "$ROOT_DIR/printer-connector" "$STAGE_DIR/"
rm -rf "$STAGE_DIR/printer-connector/data"
cp "$ROOT_DIR/package.json" "$STAGE_DIR/package.json"

cat > "$STAGE_DIR/Instalar.bat" <<'EOF'
@echo off
setlocal
set "SCRIPT=%~dp0printer-connector\install-windows.ps1"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "Unblock-File -LiteralPath '%SCRIPT%' -ErrorAction SilentlyContinue; & '%SCRIPT%'"
if errorlevel 1 (
  echo.
  echo No se pudo instalar la consola POS. Revisa el error anterior.
)
pause
EOF

rm -f "$OUTPUT_FILE"
cd "$BUILD_DIR"
zip -r "$OUTPUT_FILE" PaseoTicketPrinter
echo "$OUTPUT_FILE"
