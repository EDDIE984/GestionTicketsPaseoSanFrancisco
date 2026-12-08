$ErrorActionPreference = "Stop"

$InstallDir = Join-Path $env:LOCALAPPDATA "PaseoTicketPrinter"
# Datos del modo contingencia: carpeta APARTE que la reinstalacion nunca borra.
$ContingenciaDir = Join-Path $env:LOCALAPPDATA "PaseoTicketPrinterData\contingencia"
$ProjectDir = Split-Path -Parent $PSScriptRoot
$TaskName = "Paseo Ticket Printer"
$PrinterName = if ($env:PRINTER_NAME) {
  $env:PRINTER_NAME
} else {
  $detected = Get-Printer -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like "*EPSON*" -or $_.Name -like "*TM-T*" -or $_.Name -like "*TM_T*" } |
    Select-Object -First 1
  if ($detected) { $detected.Name } else { "EPSON_TM_T20III" }
}
$PrinterToken = if ($env:PRINTER_TOKEN) { $env:PRINTER_TOKEN } else { "" }

$NodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCommand) {
  Write-Host "Node.js no esta instalado. Instala Node.js LTS y vuelve a ejecutar este instalador." -ForegroundColor Red
  exit 1
}
$NodePath = $NodeCommand.Source

Write-Host "Deteniendo consola POS anterior..." -ForegroundColor Cyan
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue

Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine.Contains("PaseoTicketPrinter") } |
  ForEach-Object {
    try {
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    } catch {}
  }

Write-Host "Limpiando instalacion anterior..." -ForegroundColor Cyan
Remove-Item -Path $InstallDir -Recurse -Force -ErrorAction SilentlyContinue

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Write-Host "Copiando archivos de la consola POS..." -ForegroundColor Cyan
Copy-Item -Path (Join-Path $ProjectDir "printer-connector") -Destination $InstallDir -Recurse -Force
Copy-Item -Path (Join-Path $ProjectDir "package.json") -Destination $InstallDir -Force
Get-ChildItem -Path $InstallDir -Recurse -Include *.ps1 | Unblock-File -ErrorAction SilentlyContinue

$EnvFile = Join-Path $InstallDir ".env"
@"
PRINTER_MODE=system
PRINTER_NAME=$PrinterName
PRINTER_CONNECTOR_HOST=127.0.0.1
PRINTER_CONNECTOR_PORT=3010
PRINTER_TOKEN=$PrinterToken
PRINTER_CONTINGENCIA_DIR=$ContingenciaDir
"@ | Set-Content -Path $EnvFile -Encoding UTF8

New-Item -ItemType Directory -Force -Path $ContingenciaDir | Out-Null

if (-not (Test-Path (Join-Path $InstallDir "printer-connector\public\contingencia\contingencia.html"))) {
  Write-Host "Advertencia: este instalador no incluye el aplicativo de contingencia." -ForegroundColor Yellow
}
if (-not (Test-Path (Join-Path $InstallDir "printer-connector\contingencia-clave-publica.pem"))) {
  Write-Host "Advertencia: falta la clave publica de contingencia; no se aceptara la configuracion del dia." -ForegroundColor Yellow
}

Write-Host "Creando acceso directo 'Tickets - Contingencia' en el escritorio..." -ForegroundColor Cyan
$Desktop = [Environment]::GetFolderPath("Desktop")
$Shortcut = Join-Path $Desktop "Tickets - Contingencia.url"
"[InternetShortcut]`r`nURL=http://127.0.0.1:3010/contingencia`r`n" | Set-Content -Path $Shortcut -Encoding ASCII

Write-Host "Pre-compilando driver de impresora RAW (espera un momento)..." -ForegroundColor Cyan
$WorkerPs1 = Join-Path $InstallDir "printer-connector\windows-raw-worker.ps1"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $WorkerPs1 -CompileOnly
if ($LASTEXITCODE -ne 0) {
  Write-Host "Advertencia: no se pudo pre-compilar el driver RAW. La primera impresion tardara mas." -ForegroundColor Yellow
}

$Action = New-ScheduledTaskAction -Execute $NodePath -Argument "printer-connector/server.js" -WorkingDirectory $InstallDir
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Write-Host "Registrando servicio de impresion..." -ForegroundColor Cyan
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Principal $Principal -Settings $Settings | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "Conector instalado en $InstallDir" -ForegroundColor Green
Write-Host "Consola local: http://127.0.0.1:3010" -ForegroundColor Green
Write-Host "Contingencia sin internet: http://127.0.0.1:3010/contingencia (datos en $ContingenciaDir)" -ForegroundColor Green
