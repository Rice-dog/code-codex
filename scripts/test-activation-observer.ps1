$ErrorActionPreference='Stop'
$source=Get-Content -LiteralPath (Join-Path $PSScriptRoot '../installer/src/install/execute.ps1') -Raw -Encoding UTF8
$match=[regex]::Match($source,"(?ms)^                    if \(\`$event.source -eq 'launcher' -and \`$event.action -eq 'activation lifetime'.*?^                    }")
if (-not $match.Success) { throw 'Production delegated activation observer not found.' }
$test=[scriptblock]::Create('param($event,$Version,$installedCommandLine,$activation) foreach($observation in @(1)){'+$match.Value+'}; $activation.Id')
$shell=Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$proxy=[pscustomobject]@{Id=$PID;StartTime=$null}
$activationFloor=[DateTime]::UtcNow.AddSeconds(-1)
$worker=Start-Process -FilePath $shell -ArgumentList @('-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 15') -WindowStyle Hidden -PassThru
try {
 $script:ActivationReport=[ordered]@{pid=$proxy.Id}
 $event=[pscustomobject]@{source='launcher';action='activation lifetime';outcome='delegated';details=[pscustomobject]@{version='fixture';pid=$worker.Id}}
 $id=& $test $event 'fixture' $shell $proxy
 if ($id -ne $worker.Id -or $script:ActivationReport.proxyPid -ne $proxy.Id -or -not $script:ActivationReport.delegated) { throw 'Installer did not follow the verified independent worker.' }
 $rejected=$false
 try { & $test $event 'fixture' 'C:/not-the-installed-core.exe' $proxy | Out-Null } catch { $rejected=$_.Exception.Message -like '*CC-ACTIVATE-LIFETIME-004*' }
 if (-not $rejected) { throw 'Unexpected image was not rejected.' }
 $activationFloor=$worker.StartTime.ToUniversalTime().AddMinutes(1)
 $rejected=$false
 try { & $test $event 'fixture' $shell $proxy | Out-Null } catch { $rejected=$_.Exception.Message -like '*CC-ACTIVATE-LIFETIME-004*' }
 if (-not $rejected) { throw 'Stale delegated worker was not rejected.' }
 $wrongVersion=& $test $event 'other' $shell $proxy
 if ($wrongVersion -ne $proxy.Id) { throw 'Unrelated version changed the observed process.' }
 $matchReady=[regex]::Match($source,"(?ms)^                    if \(\`$event.source -eq 'renderer'.*?^                    }")
 if (-not $matchReady.Success) { throw 'Production activation readiness condition not found.' }
 $check=[scriptblock]::Create('param($event,$Version) $script:ActivationReport=@{outcome="waiting"}; foreach($observation in @(1)){'+$matchReady.Value+'}; $script:ActivationReport.outcome')
 $tree=[pscustomobject]@{source='renderer';action='file tree state';outcome='ready';details=[pscustomobject]@{version='fixture';visible=$true;bridgeAvailable=$true}}
 if ((& $check $tree 'fixture') -ne 'ready') { throw 'Visible expected version with Bridge did not confirm activation.' }
 if ((& $check $tree 'other') -ne 'waiting') { throw 'Stale version confirmed activation.' }
 $tree.details.bridgeAvailable=$false
 if ((& $check $tree 'fixture') -ne 'waiting') { throw 'Disconnected tree confirmed activation.' }
 $tree.details.bridgeAvailable=$true; $tree.details.visible=$false
 if ((& $check $tree 'fixture') -ne 'waiting') { throw 'Hidden tree confirmed activation.' }
 Write-Output '8 production installer checks passed: activation worker ownership, exact version, visible tree and live Bridge.'
} finally {
 # Only this fixture's exact retained Process object is closed; no user process.
 $worker.Refresh();if(-not $worker.HasExited){$worker.Kill()};$worker.Dispose()
}

$projection=[regex]::Match($source,'(?m)^    \$detail = .*ActivationReport.*$')
if (!$projection.Success) { throw 'Missing activation detail projection.' }
$script:ActivationReport=[ordered]@{code='CC-INSTALL-ACTIVATE-003';outcome='readiness-timeout';stage='renderer';elapsedMs=45000;reason='private'}
. ([scriptblock]::Create($projection.Value))
$receipt=$detail | ConvertTo-Json -Compress | ConvertFrom-Json
if ($receipt.code -ne 'CC-INSTALL-ACTIVATE-003' -or $receipt.stage -ne 'renderer' -or $receipt.elapsedMs -ne 45000 -or $receipt.reason) { throw 'Invalid activation detail receipt.' }
Write-Output 'Activation detail fields retained without private data.'
$diagnostics=Get-Content -LiteralPath (Join-Path $PSScriptRoot '../installer/src/install/diagnostics.ps1') -Raw -Encoding UTF8
$marker=[regex]::Match($diagnostics,'(?ms)^function Publish-CodeCodexUpdateMarker.*?^}')
$finish=[regex]::Match($diagnostics,'(?ms)^function Publish-CodeCodexAutomaticSetupCompletion.*?^}')
if(!$marker.Success -or !$finish.Success){throw 'Production update writers not found.'}
. ([scriptblock]::Create($marker.Value))
. ([scriptblock]::Create($finish.Value))
function Trace-Install { throw 'A production receipt could not be written.' }
$fixture=New-Item -ItemType Directory -Path ([IO.Path]::Combine([IO.Path]::GetTempPath(),'CodeCodex-update-test-'+[Guid]::NewGuid()))
$previousReady=$env:CLE_UPDATE_WINDOW_READY
$previousTracking=$env:CLE_UPDATE_TRACK_INSTALL
$previousState=$env:CLE_PROGRESS_STATE_PATH
try {
 $env:CLE_UPDATE_WINDOW_READY=Join-Path $fixture.FullName 'window-ready'
 $env:CLE_PROGRESS_STATE_PATH=Join-Path $fixture.FullName 'state'
 $env:CLE_UPDATE_TRACK_INSTALL='0'
 Publish-CodeCodexUpdateMarker 'files-installed' 'committed'
 if(Test-Path -LiteralPath (Join-Path $fixture.FullName 'files-installed')){throw 'Legacy setup should not create receipts the old updater cannot read.'}
 $env:CLE_UPDATE_TRACK_INSTALL='1'
 Publish-CodeCodexAutomaticSetupCompletion
 Publish-CodeCodexUpdateMarker 'files-installed' 'committed'
 $state=(Get-Content -Raw -LiteralPath $env:CLE_PROGRESS_STATE_PATH) -split '\|',4
 if($state[1] -ne 'finish' -or $state[2] -ne '100'){throw 'Automatic setup did not use the original completion page.'}
 if((Get-Content -Raw -LiteralPath (Join-Path $fixture.FullName 'files-installed')) -ne 'committed'){throw 'File commit receipt missing.'}
 if(Test-Path -LiteralPath (Join-Path $fixture.FullName 'activation-result')){throw 'The install commit produced a premature activation receipt.'}
 Publish-CodeCodexUpdateMarker 'activation-result' 'ready'
 if((Get-Content -Raw -LiteralPath (Join-Path $fixture.FullName 'activation-result')) -ne 'ready'){throw 'Activation terminal receipt missing.'}
 Write-Output '5 production update checks passed: legacy opt-out, original finish page, file-commit receipt, no early activation receipt and separate ready result.'
} finally {
 $env:CLE_UPDATE_WINDOW_READY=$previousReady
 $env:CLE_UPDATE_TRACK_INSTALL=$previousTracking
 $env:CLE_PROGRESS_STATE_PATH=$previousState
 foreach($name in @('state','files-installed','activation-result','files-installed.tmp','activation-result.tmp')){
  Remove-Item -LiteralPath (Join-Path $fixture.FullName $name) -ErrorAction SilentlyContinue
 }
 Remove-Item -LiteralPath $fixture.FullName
}
