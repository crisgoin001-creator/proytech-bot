# Set fijo de casos clave del bot (no envía nada a WhatsApp). Costo aprox. US$ 0.08 por corrida.
# Uso: powershell -ExecutionPolicy Bypass -File pruebas\correr_pruebas.ps1 [-Solo id1,id2]
param([string[]]$Solo)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$raiz = Split-Path $PSScriptRoot -Parent
Set-Location $raiz
node pruebas\generar_excel.js | Out-Null
$env:OPENROUTER_API_KEY = ((Get-Content .env | Select-String '^OPENROUTER_API_KEY=').Line -split '=', 2)[1]
$env:PORT = '3999'; $env:SIM_LIBRE_HASTA = '2099-01-01'; $env:WHATSAPP_TOKEN = 'x'; $env:PHONE_NUMBER_ID = 'x'; $env:SUPABASE_URL = ''
$srv = Start-Process node -ArgumentList 'server.js' -PassThru -WindowStyle Hidden
Start-Sleep 6
$casos = Get-Content -Raw -Encoding UTF8 pruebas\casos_clave.json | ConvertFrom-Json
if ($Solo) { $ids = $Solo -join ',' -split ','; $casos = $casos | Where-Object { $ids -contains $_.id } }
$out = @("# Pruebas clave $(Get-Date -Format 'yyyy-MM-dd HH:mm')")
try {
  foreach ($c in $casos) {
    $body = @{ origen = $c.origen; turnos = $c.turnos }
    if ($c.pdf_url) { $body.pdf_url = $c.pdf_url; $body.pdf_en = $c.pdf_en }
    if ($c.ficha) { $body.ficha = $c.ficha }
    $json = $body | ConvertTo-Json -Compress -Depth 5
    try { $r = Invoke-RestMethod -Uri http://localhost:3999/salud/simular -Method Post -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8' -TimeoutSec 300 }
    catch { $out += "`n## $($c.id): ERROR $($_.Exception.Message)"; continue }
    $out += "`n## $($c.id)`nDebe: $($c.debe)"
    foreach ($p in $r.pasos) { $out += "CLI: $($p.cliente)"; $out += "BOT: $($p.bot)"; $out += "   [conf=$($p.confianza) adm=$($p.consultar_admin) $($p.pregunta_admin)]" }
    if ($r.error) { $out += "ERR $($r.error)" }
  }
} finally { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
$archivo = "pruebas\resultado_$(Get-Date -Format 'yyyy-MM-dd_HHmm').md"
$out -join "`n" | Set-Content -Encoding UTF8 $archivo
Write-Output "Listo: $archivo"
