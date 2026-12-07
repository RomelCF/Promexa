$ErrorActionPreference = 'Stop'

$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$dataDirectory = Join-Path $repositoryRoot 'data\osrm-lima'
$pbfPath = Join-Path $dataDirectory 'Lima.osm.pbf'
$checksumPath = Join-Path $dataDirectory 'CHECKSUM.txt'
$image = 'osrm/osrm-backend:v5.25.0'
$mountPath = $dataDirectory.Replace('\', '/')

New-Item -ItemType Directory -Force -Path $dataDirectory | Out-Null
Invoke-WebRequest -Uri 'https://download.bbbike.org/osm/bbbike/Lima/CHECKSUM.txt' -OutFile $checksumPath

$checksumLine = Select-String -Path $checksumPath -Pattern '\sLima\.osm\.pbf$' | Select-Object -First 1
if (-not $checksumLine) {
  throw 'No se encontro el checksum del mapa PBF de Lima.'
}
$expectedChecksum = ($checksumLine.Line -split '\s+')[0].ToLowerInvariant()

if (-not (Test-Path $pbfPath)) {
  Invoke-WebRequest -Uri 'https://download.bbbike.org/osm/bbbike/Lima/Lima.osm.pbf' -OutFile $pbfPath
}

$actualChecksum = (Get-FileHash -Path $pbfPath -Algorithm MD5).Hash.ToLowerInvariant()
if ($actualChecksum -ne $expectedChecksum) {
  throw 'El checksum del archivo PBF no coincide. Elimina data\osrm-lima\Lima.osm.pbf y vuelve a ejecutar este script.'
}

& docker pull $image
if ($LASTEXITCODE -ne 0) { throw 'No se pudo descargar la imagen de OSRM.' }

function Invoke-OsrmTool([string[]]$OsrmArguments) {
  & docker run --rm --cpus=2 --memory=2g --volume "${mountPath}:/data" $image @OsrmArguments
  if ($LASTEXITCODE -ne 0) {
    throw "Falló el procesamiento de OSRM: $($OsrmArguments -join ' ')"
  }
}

$requiredGraphFiles = @('Lima.osrm', 'Lima.osrm.partition', 'Lima.osrm.cells', 'Lima.osrm.cell_metrics', 'Lima.osrm.mldgr')
$graphReady = $true
foreach ($graphFile in $requiredGraphFiles) {
  if (-not (Test-Path (Join-Path $dataDirectory $graphFile))) {
    $graphReady = $false
    break
  }
}

if (-not $graphReady) {
  Invoke-OsrmTool @('osrm-extract', '--threads', '2', '--profile', '/opt/car.lua', '/data/Lima.osm.pbf')
  Invoke-OsrmTool @('osrm-partition', '--threads', '2', '/data/Lima.osrm')
  Invoke-OsrmTool @('osrm-customize', '--threads', '2', '/data/Lima.osrm')
}

& docker compose -f (Join-Path $repositoryRoot 'docker-compose.maps.yml') up -d osrm
if ($LASTEXITCODE -ne 0) { throw 'No se pudo iniciar el servicio OSRM.' }

$routeUrl = 'http://localhost:5000/route/v1/driving/-77.03,-12.05;-77.1,-12.1?overview=false'
$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  try {
    $route = Invoke-RestMethod -Uri $routeUrl -TimeoutSec 4
    if ($route.code -eq 'Ok' -and $route.routes.Count -gt 0) {
      $ready = $true
      break
    }
  } catch {
    Start-Sleep -Seconds 2
  }
}

if (-not $ready) {
  & docker compose -f (Join-Path $repositoryRoot 'docker-compose.maps.yml') logs --tail 40 osrm
  throw 'OSRM no respondio con una ruta de prueba. Revisa los registros del contenedor.'
}

Write-Output 'OSRM activo en http://localhost:5000 con datos de Lima.'
