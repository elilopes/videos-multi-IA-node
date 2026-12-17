[CmdletBinding()]
param(
  [string]$BlenderExe = "",
  [string]$DictionaryDir = "",
  [string]$PythonExe = "python",
  [switch]$SkipNeuralPackages
)
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DataRoot = Join-Path $Root "data\libras"
$MmsRoot = Join-Path $DataRoot "MMS-Player"
$ModelRoot = Join-Path $Root "models\libras-neural"
New-Item -ItemType Directory -Force -Path $DataRoot,$ModelRoot | Out-Null

if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "Git não encontrado. Instale Git for Windows e execute novamente." }
if (-not $BlenderExe) {
  $candidates = @(
    "C:\Program Files\Blender Foundation\Blender 4.2\blender.exe",
    "C:\Program Files\Blender Foundation\Blender 4.2.23\blender.exe"
  )
  $BlenderExe = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $BlenderExe -or -not (Test-Path $BlenderExe)) {
  throw "Blender 4.2.23 não localizado. Baixe o LTS indicado pelo MMS-Player e informe -BlenderExe 'C:\caminho\blender.exe'."
}
$BlenderVersion = (& $BlenderExe --version 2>&1 | Select-Object -First 1)
if ($BlenderVersion -notmatch "4\.2\.23") {
  throw "Versão incompatível com o pré-requisito documentado do MMS-Player: $BlenderVersion. Use Blender 4.2.23 LTS."
}
if (-not (Test-Path (Join-Path $MmsRoot "main.py"))) {
  if (Test-Path $MmsRoot) { Remove-Item -Recurse -Force $MmsRoot }
  git clone --depth 1 https://github.com/DFKI-SignLanguage/MMS-Player.git $MmsRoot
  if ($LASTEXITCODE -ne 0) { throw "Falha ao clonar MMS-Player." }
}
$MmsMain = Join-Path $MmsRoot "main.py"
if (-not (Test-Path $MmsMain)) { throw "Clone do MMS-Player não contém main.py." }

if (-not $DictionaryDir) { $DictionaryDir = Join-Path $DataRoot "dictionary" }
New-Item -ItemType Directory -Force -Path $DictionaryDir | Out-Null
$DictionaryDir = (Resolve-Path $DictionaryDir).Path

if (-not $SkipNeuralPackages) {
  $PythonVersion = & $PythonExe --version 2>&1
  if ($PythonVersion -notmatch "3\.11") { throw "Use Python 3.11 para este ambiente, encontrado: $PythonVersion" }
  $Venv = Join-Path $DataRoot "neural-venv"
  if (-not (Test-Path (Join-Path $Venv "Scripts\python.exe"))) { & $PythonExe -m venv $Venv }
  $VenvPython = Join-Path $Venv "Scripts\python.exe"
  & $VenvPython -m pip install --upgrade pip
  if ($LASTEXITCODE -ne 0) { throw "Falha ao atualizar pip." }
  & $VenvPython -m pip install torch --index-url https://download.pytorch.org/whl/cpu
  if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar PyTorch CPU." }
  & $VenvPython -m pip install -r (Join-Path $Root "requirements-libras-neural.txt")
  if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar dependências neurais." }
  $BaseModelPath = Join-Path $ModelRoot "base-model"
  if (-not (Test-Path (Join-Path $BaseModelPath "config.json"))) {
    & $VenvPython -c "from transformers import AutoTokenizer, AutoModelForSeq2SeqLM; p=r'$BaseModelPath'; AutoTokenizer.from_pretrained('google/mt5-small').save_pretrained(p); AutoModelForSeq2SeqLM.from_pretrained('google/mt5-small').save_pretrained(p)"
    if ($LASTEXITCODE -ne 0) { throw "Falha ao baixar o checkpoint-base mT5-small." }
  }
}

$EnvFile = Join-Path $Root ".env"
if (-not (Test-Path $EnvFile)) { New-Item -ItemType File -Path $EnvFile | Out-Null }
$Lines = @(Get-Content $EnvFile)
$Settings = [ordered]@{
  BLENDER_BIN = $BlenderExe
  MMS_PLAYER_MAIN = $MmsMain
  MMS_DICTIONARY_DIR = $DictionaryDir
  MULTIAI_LIBRAS_NEURAL_PATH = $ModelRoot
  PYTHON = $(if (Test-Path (Join-Path $DataRoot "neural-venv\Scripts\python.exe")) { Join-Path $DataRoot "neural-venv\Scripts\python.exe" } else { $PythonExe })
}
foreach ($Key in $Settings.Keys) {
  $Value = [string]$Settings[$Key]
  $Pattern = "^" + [regex]::Escape($Key) + "="
  $Lines = @($Lines | Where-Object { $_ -notmatch $Pattern })
  $Lines += "$Key=$Value"
}
[System.IO.File]::WriteAllLines($EnvFile, [string[]]$Lines, (New-Object System.Text.UTF8Encoding($false)))
Write-Host ""
Write-Host "Infraestrutura base configurada:"
Write-Host "Blender: $BlenderVersion"
Write-Host "MMS-Player: $MmsMain"
Write-Host "Dicionário Libras: $DictionaryDir"
Write-Host "Modelo neural: $ModelRoot"
Write-Host ""
Write-Warning "O diretório do dicionário foi criado, mas não contém animações Libras validadas. A geração ficará bloqueada até importar clipes e manifesto com direitos confirmados."
Write-Warning "O mT5-small é apenas o modelo-base multilíngue. O ajuste fino requer corpus paralelo pt-br/glosa Libras; ainda não é um tradutor Libras treinado."
Write-Host "Feche e reinicie o MultiAI para carregar as variáveis do .env."
