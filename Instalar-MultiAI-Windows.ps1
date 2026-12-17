$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$Host.UI.RawUI.WindowTitle = 'MultiAI Film Studio - Instalador Windows'

function Refresh-Path {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = @($machine, $user, $env:Path) -join ';'
}

function Has-Command([string]$Name) {
  return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Install-WingetPackage([string]$Id, [string]$Label) {
  if (-not (Has-Command 'winget')) {
    throw "$Label não está instalado e o winget não está disponível. Instale o App Installer da Microsoft e execute novamente."
  }
  Write-Host "Instalando $Label..." -ForegroundColor Cyan
  & winget install --id $Id --exact --silent --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) { throw "O winget falhou ao instalar $Label (código $LASTEXITCODE)." }
  Refresh-Path
}

try {
  Write-Host 'MultiAI Film Studio - preparação nativa para Windows' -ForegroundColor Cyan

  if (-not (Has-Command 'node')) { Install-WingetPackage 'OpenJS.NodeJS.LTS' 'Node.js LTS' }
  if (-not (Has-Command 'npm')) { throw 'npm não foi encontrado após a instalação do Node.js. Feche e abra o terminal e execute novamente.' }
  if (-not (Has-Command 'git')) { Install-WingetPackage 'Git.Git' 'Git for Windows' }
  if (-not (Has-Command 'ffmpeg')) { Install-WingetPackage 'Gyan.FFmpeg' 'FFmpeg' }

  $pythonExe = $null
  if (Has-Command 'py') {
    foreach ($version in @('3.12', '3.11', '3.10')) {
      try {
        $candidate = (& py "-$version" -c 'import sys; print(sys.executable)' 2>$null | Select-Object -First 1).Trim()
        if ($candidate -and (Test-Path -LiteralPath $candidate)) { $pythonExe = $candidate; break }
      } catch {}
    }
  }
  if (-not $pythonExe -and (Has-Command 'python')) {
    try {
      $candidate = (& python -c 'import sys; print(sys.executable)' 2>$null | Select-Object -First 1).Trim()
      $version = (& python -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")' 2>$null | Select-Object -First 1).Trim()
      if ($candidate -and $version -in @('3.10', '3.11', '3.12')) { $pythonExe = $candidate }
    } catch {}
  }
  if (-not $pythonExe) {
    Install-WingetPackage 'Python.Python.3.12' 'Python 3.12'
    if (Has-Command 'py') { $pythonExe = (& py -3.12 -c 'import sys; print(sys.executable)' | Select-Object -First 1).Trim() }
    elseif (Has-Command 'python') { $pythonExe = (& python -c 'import sys; print(sys.executable)' | Select-Object -First 1).Trim() }
  }
  if (-not $pythonExe -or -not (Test-Path -LiteralPath $pythonExe)) { throw 'Python 3.10, 3.11 ou 3.12 não foi localizado. Instale Python e execute novamente.' }
  $env:MULTIAI_PYTHON = $pythonExe

  Write-Host "Node: $(& node --version)" -ForegroundColor Green
  Write-Host "Python: $pythonExe" -ForegroundColor Green
  Write-Host "Git: $(git --version)" -ForegroundColor Green
  Write-Host "FFmpeg: $(ffmpeg -version | Select-Object -First 1)" -ForegroundColor Green

  if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'node_modules/vite'))) {
    Write-Host 'Instalando dependências JavaScript...' -ForegroundColor Cyan
    & npm install
    if ($LASTEXITCODE -ne 0) { throw 'npm install falhou.' }
  }

  Write-Host 'Iniciando MultiAI Film Studio...' -ForegroundColor Green
  & npm run start
  if ($LASTEXITCODE -ne 0) { throw "O MultiAI Film Studio encerrou com código $LASTEXITCODE." }
}
catch {
  Write-Host ("ERRO: " + $_.Exception.Message) -ForegroundColor Red
  Write-Host 'Verifique os pré-requisitos e tente novamente.' -ForegroundColor Yellow
  Read-Host 'Pressione Enter para fechar'
  exit 1
}
