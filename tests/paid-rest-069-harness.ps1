param(
  [string]$ContainerName = "watts-paid-rest-069-$([DateTime]::UtcNow.ToString('yyyyMMddHHmmss'))"
)

$ErrorActionPreference = 'Stop'

docker info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) {
  throw 'Docker Desktop is not running. Start it before running this local harness.'
}

# No host port, production URL, project environment file, or external network.
docker run --detach --rm --name $ContainerName --network none `
  --env POSTGRES_USER=watts_test `
  --env POSTGRES_PASSWORD=watts_disposable_test_only `
  --env POSTGRES_DB=watts_paid_rest_069 `
  postgres:16-alpine
if ($LASTEXITCODE -ne 0) { throw 'Could not create disposable PostgreSQL container.' }

$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  docker exec $ContainerName pg_isready -U watts_test -d watts_paid_rest_069 *> $null
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Seconds 1
}
if (-not $ready) { throw "PostgreSQL did not become ready. Remove container: docker rm -f $ContainerName" }

Write-Output "Disposable container: $ContainerName"
Write-Output "Open local psql: docker exec -it $ContainerName psql -U watts_test -d watts_paid_rest_069"
Write-Output "Remove after testing: docker rm -f $ContainerName"
