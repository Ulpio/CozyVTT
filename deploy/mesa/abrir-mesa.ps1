# Abre a mesa: liga o Docker Desktop se for preciso, sobe os contêineres, espera
# o site responder, confere a Tailscale e guarda um backup. Não atualiza nem
# reconstrói nada. Um clique duplo em abrir-mesa.cmd roda isto.
#   -SemTailscale e -SemBackup pulam esses passos.

param(
  [string]$Pasta = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [switch]$SemTailscale,
  [switch]$SemBackup
)

$ErrorActionPreference = 'Stop'
$amigosEntram = $false
$avisos = New-Object System.Collections.Generic.List[string]

function Write-Passo($texto) { Write-Host "`n> $texto" -ForegroundColor Cyan }
function Write-Certo($texto) { Write-Host "  OK  $texto" -ForegroundColor Green }
function Add-Aviso($texto) { Write-Host "  !!  $texto" -ForegroundColor Yellow; $avisos.Add($texto) }
function Stop-Mesa($texto) { Write-Host "`nNão deu para abrir a mesa: $texto" -ForegroundColor Red; exit 1 }

# Um programa que escreve em stderr não pode derrubar o script: só o código de
# saída diz se ele falhou.
function Invoke-Programa([string]$Programa, [string[]]$Argumentos) {
  $antes = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $saida = & $Programa @Argumentos 2>&1 | ForEach-Object { "$_" }
    return [pscustomobject]@{ Codigo = $LASTEXITCODE; Saida = ($saida -join "`n") }
  } finally { $ErrorActionPreference = $antes }
}

function Wait-Ate([int]$Segundos, [scriptblock]$Condicao) {
  $fim = (Get-Date).AddSeconds($Segundos)
  do {
    if (& $Condicao) { return $true }
    Start-Sleep -Seconds 2
  } while ((Get-Date) -lt $fim)
  return $false
}

function Test-Site([string]$Endereco) {
  try {
    $r = Invoke-WebRequest -Uri "$Endereco/api/setup/status" -UseBasicParsing -TimeoutSec 10
    return $r.StatusCode -eq 200
  } catch { return $false }
}

function Read-Env([string]$Nome) {
  $linha = Get-Content (Join-Path $Pasta '.env') -Encoding UTF8 | Where-Object { $_ -match "^$Nome=" } | Select-Object -Last 1
  if ($linha) { return ($linha -replace "^$Nome=", '').Trim().Trim('"') }
  return ''
}

if (-not (Test-Path (Join-Path $Pasta '.env'))) { Stop-Mesa "a pasta $Pasta não tem o arquivo .env do servidor." }
# Sem este arquivo os contêineres teriam os nomes do stack de desenvolvimento.
if (-not (Test-Path (Join-Path $Pasta 'docker-compose.override.yml'))) { Stop-Mesa "a pasta $Pasta não é a do servidor (falta o docker-compose.override.yml)." }
Set-Location $Pasta
$porta = Read-Env 'HTTP_PORT'
if (-not $porta) { $porta = '127.0.0.1:80' }
if ($porta -notmatch ':') { $porta = "127.0.0.1:$porta" }
$local = "http://$porta"

Write-Passo 'Docker'
$docker = 'C:\Program Files\Docker\Docker\resources\bin\docker.exe'
if (-not (Test-Path $docker)) { Stop-Mesa 'o Docker Desktop não está instalado no lugar de sempre.' }
$env:PATH = "$env:PATH;$(Split-Path $docker)"
$dockerPronto = { (Invoke-Programa $docker @('version', '--format', '{{.Server.Version}}')).Codigo -eq 0 }
if (-not (& $dockerPronto)) {
  Write-Host '  Abrindo o Docker Desktop. Pode levar uns dois minutos...'
  Start-Process 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
  if (-not (Wait-Ate 240 $dockerPronto)) { Stop-Mesa 'o Docker não respondeu em 4 minutos. Veja a janela do Docker Desktop e tente de novo.' }
}
Write-Certo 'O Docker está rodando.'

Write-Passo 'Servidor'
$subida = Invoke-Programa $docker @('compose', 'up', '-d', '--no-build')
if ($subida.Codigo -ne 0) { Write-Host $subida.Saida; Stop-Mesa 'os contêineres não subiram (o erro está acima).' }
if (-not (Wait-Ate 180 { Test-Site $local })) { Stop-Mesa "o site não respondeu em $local. Veja: docker compose logs --tail 50 backend" }
Write-Certo "O site responde em $local"

if (-not $SemBackup) {
  Write-Passo 'Backup de antes da sessão'
  $bash = 'C:\Program Files\Git\bin\bash.exe'
  $copia = if (Test-Path $bash) { Invoke-Programa $bash @('-lc', "cd '$($Pasta -replace '\\', '/')' && bash deploy/mesa/backup.sh") }
  if ($copia -and $copia.Codigo -eq 0) { Write-Certo 'Banco e arquivos guardados.' }
  else { Add-Aviso 'O backup falhou. A mesa abre assim mesmo; veja MesaBackups\backup.log.' }
}

$disco = Get-PSDrive -Name $Pasta.Substring(0, 1)
if ($disco.Free -lt 10GB) { Add-Aviso ("Só restam {0:N0} GB livres no disco." -f ($disco.Free / 1GB)) }

if (-not $SemTailscale) {
  Write-Passo 'Acesso dos amigos (Tailscale)'
  $tailscale = 'C:\Program Files\Tailscale\tailscale.exe'
  $publico = (Read-Env 'CORS_ORIGIN').Split(',')[0].Trim().TrimEnd('/')
  if (-not (Test-Path $tailscale)) { Add-Aviso 'A Tailscale não está instalada: os amigos não conseguem entrar.' }
  else {
    $estado = {
      $r = Invoke-Programa $tailscale @('status', '--json')
      if ($r.Saida -match '"BackendState":\s*"(\w+)"') { $Matches[1] } else { '' }
    }
    if ((& $estado) -ne 'Running') {
      # A janela da Tailscale é quem liga a conexão da conta do Windows.
      Start-Process 'C:\Program Files\Tailscale\tailscale-ipn.exe'
      [void](Wait-Ate 40 { @('Running', 'NeedsLogin', 'Stopped') -contains (& $estado) })
      # Logo ao abrir ela passa por "Stopped" antes de conectar.
      [void](Wait-Ate 20 { @('Running', 'NeedsLogin') -contains (& $estado) })
    }
    $agora = & $estado
    if ($agora -eq 'NeedsLogin') { Add-Aviso 'A Tailscale pede login: clique no ícone dela perto do relógio, entre na sua conta e rode este arquivo de novo.' }
    elseif ($agora -ne 'Running') { Add-Aviso "A Tailscale não conectou (estado: $agora). Clique no ícone dela perto do relógio e escolha Connect." }
    else {
      Write-Certo 'A Tailscale está conectada.'
      $serve = Invoke-Programa $tailscale @('serve', 'status')
      if ($serve.Saida -notmatch [regex]::Escape($porta) -and $serve.Saida -notmatch ":$($porta.Split(':')[-1])\b") {
        Add-Aviso "O site ainda não está publicado. Rode uma vez: & '$tailscale' serve --bg http://$porta"
      } elseif (-not $publico) { Add-Aviso 'Falta o endereço público em CORS_ORIGIN, no arquivo .env.' }
      elseif (Wait-Ate 30 { Test-Site $publico }) { $amigosEntram = $true; Write-Certo "Os amigos entram por $publico" }
      else { Add-Aviso "$publico não respondeu daqui. Confira se é o mesmo endereço de: & '$tailscale' serve status" }
    }
  }
}

Write-Host ''
if ($avisos.Count -eq 0) { Write-Host 'A mesa está aberta. Bom jogo!' -ForegroundColor Green }
else {
  Write-Host "A mesa abriu neste PC, com $($avisos.Count) aviso(s):" -ForegroundColor Yellow
  $avisos | ForEach-Object { Write-Host "  - $_" }
}
Write-Host "  Neste PC: $local"
if ($amigosEntram) { Write-Host "  Amigos:   $publico" }
