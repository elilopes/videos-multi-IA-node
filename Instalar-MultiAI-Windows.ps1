$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$Host.UI.RawUI.WindowTitle = 'MultiAI Film Studio - Instalador Windows'

function Has-Command([string]$Name) {
  return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Refresh-Path {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = @($machine, $user, $env:Path) -join ';'
}

function Stop-WithMessage([string]$Message) {
  Write-Host $Message -ForegroundColor Red
  Read-Host 'Pressione Enter para fechar'
  exit 1
}

try {
  Write-Host 'MultiAI Film Studio - verificação de compatibilidade' -ForegroundColor Cyan

  # Use WMI for compatibility with Windows PowerShell versions shipped with older Windows.
  $os = Get-WmiObject -Class Win32_OperatingSystem
  $version = [Version]$os.Version
  $architecture = [string]$os.OSArchitecture
  $isX64 = ($architecture -match '64') -or ($env:PROCESSOR_ARCHITEW6432 -eq 'AMD64')
  if (-not $isX64) {
    Stop-WithMessage 'Este instalador exige Windows de 64 bits (x64).'
  }

  if ($version.Major -eq 6 -and $version.Minor -le 3) {
    $legacyName = 'Windows legado'
    if ($version.Minor -eq 1) { $legacyName = 'Windows 7' }
    elseif ($version.Minor -eq 2) { $legacyName = 'Windows 8' }
    elseif ($version.Minor -eq 3) { $legacyName = 'Windows 8.1' }
    Stop-WithMessage "$legacyName não pode hospedar o modo local: não existe runtime Node.js moderno oficialmente suportado para esse sistema. Use o modo servidor em uma máquina atualizada e acesse a partir de um navegador moderno. Consulte docs/WINDOWS-COMPATIBILITY.md."
  }
  if ($version.Major -ne 10) {
    Stop-WithMessage "Versão do Windows não validada para instalação local: $($os.Caption) ($($os.Version)). Consulte docs/WINDOWS-COMPATIBILITY.md."
  }

  Write-Host "Sistema: $($os.Caption) | Build: $($os.BuildNumber) | $architecture" -ForegroundColor Green

  if (-not (Has-Command 'node')) {
    if (-not (Has-Command 'winget')) {
      Stop-WithMessage 'Node.js 22 ou superior não foi encontrado e winget não está disponível. Instale uma versão LTS x64 em https://nodejs.org/ e execute novamente.'
    }
    Write-Host 'Instalando Node.js LTS x64...' -ForegroundColor Cyan
    & winget install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { Stop-WithMessage "O winget falhou ao instalar Node.js (código $LASTEXITCODE)." }
    Refresh-Path
  }

  if (-not (Has-Command 'node')) {
    Stop-WithMessage 'Node.js não foi encontrado após a instalação. Feche e abra o terminal e execute novamente.'
  }
  $nodeVersionText = (& node -p "process.versions.node" 2>$null | Select-Object -First 1).Trim()
  try { $nodeVersion = [Version]$nodeVersionText } catch { Stop-WithMessage "Não foi possível identificar a versão do Node.js: $nodeVersionText" }
  if ($nodeVersion.Major -lt 22) {
    Stop-WithMessage "Node.js $nodeVersionText é antigo. O projeto exige Node.js 22 ou superior. Atualize em https://nodejs.org/."
  }

  if (-not (Has-Command 'npm')) {
    Stop-WithMessage 'npm não foi encontrado. Reinstale Node.js LTS x64 incluindo npm.'
  }
  if (-not (Has-Command 'git') -and (Has-Command 'winget')) {
    Write-Host 'Instalando Git for Windows...' -ForegroundColor Cyan
    & winget install --id Git.Git --exact --silent --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { throw "O winget falhou ao instalar Git (código $LASTEXITCODE)." }
    Refresh-Path
  }
  if (-not (Has-Command 'ffmpeg') -and (Has-Command 'winget')) {
    Write-Host 'Instalando FFmpeg...' -ForegroundColor Cyan
    & winget install --id Gyan.FFmpeg --exact --silent --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { Write-Warning 'FFmpeg não foi instalado. Recursos que dependem dele ficarão indisponíveis.' }
    Refresh-Path
  }

  Write-Host "Node.js: $nodeVersionText" -ForegroundColor Green
  Write-Host "npm: $(npm --version)" -ForegroundColor Green
  if (Has-Command 'git') { Write-Host "Git: $(git --version)" -ForegroundColor Green }
  if (Has-Command 'ffmpeg') { Write-Host "FFmpeg: $(ffmpeg -version | Select-Object -First 1)" -ForegroundColor Green }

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
  Write-Host 'Verifique os pré-requisitos e consulte docs/WINDOWS-COMPATIBILITY.md.' -ForegroundColor Yellow
  Read-Host 'Pressione Enter para fechar'
  exit 1
}
