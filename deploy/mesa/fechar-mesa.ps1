# Fecha a mesa: guarda um backup e para os contêineres, sem apagar nada. Um
# clique duplo em fechar-mesa.cmd roda isto. O Docker Desktop continua aberto.

param([string]$Pasta = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path, [switch]$SemBackup)

if (-not (Test-Path (Join-Path $Pasta 'docker-compose.override.yml'))) {
  Write-Host "A pasta $Pasta não é a do servidor." -ForegroundColor Red; exit 1
}
Set-Location $Pasta
$env:PATH = "$env:PATH;C:\Program Files\Docker\Docker\resources\bin"

if (-not $SemBackup) {
  Write-Host 'Guardando o backup...'
  & 'C:\Program Files\Git\bin\bash.exe' -lc "cd '$($Pasta -replace '\\', '/')' && bash deploy/mesa/backup.sh"
  if ($LASTEXITCODE -ne 0) {
    # Sem o backup a mesa fica aberta: parar agora esconderia o problema.
    Write-Host 'O backup falhou, então a mesa continua aberta. Veja MesaBackups\backup.log.' -ForegroundColor Red
    exit 1
  }
}
docker compose stop
if ($LASTEXITCODE -ne 0) { Write-Host 'Os contêineres não pararam.' -ForegroundColor Red; exit 1 }
Write-Host 'A mesa está fechada. Tudo fica guardado para a próxima sessão.' -ForegroundColor Green
