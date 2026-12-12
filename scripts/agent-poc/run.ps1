param([ValidateSet('none','codex','native','json','director')][string]$Live='none')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$lab = Join-Path ([IO.Path]::GetTempPath()) ('lh-agent-' + [guid]::NewGuid().ToString('N'))
Write-Host "Disposable lab: $lab"
New-Item -ItemType Directory -Path "$lab/fixture/preview/references" -Force | Out-Null
Set-Content "$lab/fixture/preview/SKILL.md" "---\nname: preview\ndescription: preview only\n---\nUse the preview tool.".Replace('\n',[Environment]::NewLine) -Encoding ascii
Set-Content "$lab/fixture/preview/references/windows.md" 'Use 141 frame windows. Do not render.' -Encoding ascii
Copy-Item "$PSScriptRoot/lab.mjs","$PSScriptRoot/electron.cjs" $lab
Push-Location $root
try {
  & node_modules/.bin/tsx.cmd scripts/agent-poc/providers.ts
  if ($LASTEXITCODE) { throw 'Provider test failed' }
  & node_modules/.bin/esbuild.cmd src/telaPlan.ts --platform=node --format=esm --outfile="$lab/plan.mjs"
  if ($LASTEXITCODE) { throw 'Plan bundle failed' }
  if ($Live -eq 'codex') {
    $exe = Get-ChildItem "$env:LOCALAPPDATA\OpenAI\Codex\bin" -Recurse -Filter codex.exe |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (!$exe) { throw 'Codex desktop binary missing' }
    Copy-Item "$PSScriptRoot/codex.mjs" $lab
    node "$lab/codex.mjs" $exe.FullName --live
    if ($LASTEXITCODE) { throw 'Live Codex test failed' }
    return
  }
  if ($Live -eq 'director') {
    & node_modules/.bin/esbuild.cmd src/directorRuntime.ts --bundle --platform=node --format=esm --outfile="$lab/director.mjs"
    if ($LASTEXITCODE) { throw 'Director bundle failed' }
  }
  if ($Live -in 'native','json','director') {
    Copy-Item "$PSScriptRoot/deepseek.cjs" $lab
    & node_modules/.bin/esbuild.cmd src/services/llm.ts --bundle --platform=node --format=esm --outfile="$lab/llm.mjs"
    if ($LASTEXITCODE) { throw 'LLM bundle failed' }
  }
  Set-Location $lab
  if ($Live -notin 'json','director') {
  Set-Content package.json '{"private":true}' -Encoding ascii
  & npm.cmd install --prefix $lab --prefer-offline --ignore-scripts --no-audit --no-fund --fetch-retries=1 --registry=https://registry.npmjs.org '@mastra/core@1.89.0' 'zod@4.6.7' '@ai-sdk/openai-compatible@2.0.96'
  if ($LASTEXITCODE) { throw 'Lab install failed' }
  }
  if ($Live -in 'native','json','director') {
    try {
      & "$root/node_modules/electron/dist/electron.exe" deepseek.cjs "$root/data" $Live | Out-Host
      if ($LASTEXITCODE) { throw 'Live DeepSeek test failed' }
    } finally {
      $state = Join-Path $lab 'live-profile/Local State'
      if (Test-Path -LiteralPath $state) { Remove-Item -LiteralPath $state }
    }
    return
  }
  node lab.mjs
  if ($LASTEXITCODE) { throw 'Agent test failed' }
  & "$root/node_modules/electron/dist/electron.exe" electron.cjs | Out-Host
  if ($LASTEXITCODE) { throw 'Electron test failed' }
  node lab.mjs --recover
  if ($LASTEXITCODE) { throw 'Electron recovery failed' }
  node lab.mjs --crash
  if ($LASTEXITCODE -ne 73) { throw 'Unexpected exit during crash test' }
  node lab.mjs --recover
  if ($LASTEXITCODE) { throw 'Crash recovery failed' }
} finally { Pop-Location }
